<?php
declare(strict_types=1);

require_once __DIR__ . '/../core/security.php';
require_once __DIR__ . '/../core/db.php';
require_once __DIR__ . '/../core/mailer.php';

const UNITIK_COMMITTEE_RANKS = ['chairperson', 'director', 'vcp', 'head', 'member'];
const UNITIK_INVITE_TTL_DAYS = 7;
const UNITIK_ONLINE_WINDOW_SECONDS = 180;

function unitik_valid_committee_rank(string $rank): bool
{
    return in_array($rank, UNITIK_COMMITTEE_RANKS, true);
}

function unitik_committee_rank_weight(string $rank): int
{
    return match ($rank) {
        'organizer' => 6,
        'chairperson' => 5,
        'director' => 4,
        'vcp' => 3,
        'head' => 2,
        'member' => 1,
        default => 0,
    };
}

function unitik_committee_rank_label(string $rank, ?string $positionTitle = null): string
{
    if ($positionTitle !== null && trim($positionTitle) !== '') {
        return trim($positionTitle);
    }

    return match ($rank) {
        'organizer' => 'Teacher-in-Charge',
        'chairperson' => 'Chairperson',
        'director' => 'Director',
        'vcp' => 'Vice Chairperson (VCP)',
        'head' => 'Department Head',
        'member' => 'Committee Member',
        default => ucfirst($rank),
    };
}

function unitik_hash_invite_token(string $rawToken): string
{
    $secret = unitik_env('UNITIK_QR_SECRET', 'unitik-local-dev-hmac-secret-change-in-prod');
    return hash_hmac('sha256', 'CINV|' . trim($rawToken), $secret);
}

/**
 * Generates an easy-to-share temporary password with a symbol (e.g. Kevi@4829).
 */
function unitik_generate_temp_password(string $fullName, string $email): string
{
    $letters = preg_replace('/[^a-zA-Z]/', '', $fullName) ?? '';
    if (strlen($letters) < 4) {
        $localPart = explode('@', $email)[0] ?? 'user';
        $letters .= preg_replace('/[^a-zA-Z]/', '', $localPart) ?? '';
    }
    $letters = str_pad($letters, 4, 'x');
    $prefix = ucfirst(strtolower(substr($letters, 0, 4)));
    $digits = (string) random_int(1000, 9999);

    return $prefix . '@' . $digits;
}

function unitik_is_recent_online(?string $lastSeenAt): bool
{
    if ($lastSeenAt === null || trim($lastSeenAt) === '') {
        return false;
    }
    $ts = strtotime($lastSeenAt);
    if ($ts === false) {
        return false;
    }
    return (time() - $ts) <= UNITIK_ONLINE_WINDOW_SECONDS;
}

/**
 * Resolves the signed-in user's authority inside a specific committee.
 *
 * @param array<string, mixed> $user
 * @return array{
 *   committee_id: string,
 *   is_owner: bool,
 *   is_admin: bool,
 *   kind: string,
 *   rank: string,
 *   position_title: ?string,
 *   member_id: ?string,
 *   department_ids: list<string>,
 *   must_change_password: bool
 * }|null
 */
function unitik_committee_actor(PDO $pdo, array $user, string $committeeId): ?array
{
    $cStmt = $pdo->prepare(
        'SELECT id, organizer_id, status FROM committees WHERE id = :id LIMIT 1'
    );
    $cStmt->execute(['id' => $committeeId]);
    $committee = $cStmt->fetch();
    if ($committee === false) {
        return null;
    }

    if ($user['role'] === 'organizer' || $user['role'] === 'admin') {
        $isOwner = strtolower((string) $committee['organizer_id']) === strtolower((string) $user['id']);
        if ($isOwner) {
            return [
                'committee_id' => $committeeId,
                'is_owner' => true,
                'is_admin' => $user['role'] === 'admin',
                'kind' => 'organizer',
                'rank' => 'organizer',
                'position_title' => 'Teacher-in-Charge',
                'member_id' => null,
                'department_ids' => [],
                'must_change_password' => false,
            ];
        }
        if ($user['role'] === 'admin') {
            return [
                'committee_id' => $committeeId,
                'is_owner' => false,
                'is_admin' => true,
                'kind' => 'organizer',
                'rank' => 'admin',
                'position_title' => 'Super-Admin Audit',
                'member_id' => null,
                'department_ids' => [],
                'must_change_password' => false,
            ];
        }
        return null;
    }

    $mStmt = $pdo->prepare(
        "SELECT cm.id, cm.rank, cm.position_title, s.must_change_password,
                COALESCE(json_agg(cmd.department_id) FILTER (WHERE cmd.department_id IS NOT NULL), '[]'::json) AS dept_ids_json
         FROM committee_members cm
         JOIN students s ON s.id = cm.student_id
         LEFT JOIN committee_member_departments cmd ON cmd.member_id = cm.id
         WHERE cm.committee_id = :committee_id
           AND cm.student_id = :student_id
           AND cm.status = 'active'
         GROUP BY cm.id, s.must_change_password
         LIMIT 1"
    );
    $mStmt->execute([
        'committee_id' => $committeeId,
        'student_id' => $user['id'],
    ]);
    $member = $mStmt->fetch();
    if ($member === false) {
        return null;
    }

    $decodedDepts = json_decode((string) ($member['dept_ids_json'] ?? '[]'), true);
    $deptIds = [];
    if (is_array($decodedDepts)) {
        foreach ($decodedDepts as $dId) {
            if (is_string($dId) && $dId !== '') {
                $deptIds[] = strtolower($dId);
            }
        }
    }

    return [
        'committee_id' => $committeeId,
        'is_owner' => false,
        'is_admin' => false,
        'kind' => 'student',
        'rank' => (string) $member['rank'],
        'position_title' => isset($member['position_title']) && $member['position_title'] !== null
            ? (string) $member['position_title']
            : null,
        'member_id' => (string) $member['id'],
        'department_ids' => $deptIds,
        'must_change_password' => unitik_to_bool($member['must_change_password'] ?? false),
    ];
}

/**
 * Returns which ranks an actor is permitted to add/invite.
 *
 * @param array<string, mixed> $actor
 * @return list<string>
 */
function unitik_invitable_ranks(array $actor): array
{
    if (!empty($actor['must_change_password'])) {
        return [];
    }

    if (!empty($actor['is_owner'])) {
        return ['chairperson', 'director', 'vcp', 'head', 'member'];
    }

    return match ((string) ($actor['rank'] ?? '')) {
        'chairperson', 'director', 'vcp' => ['head', 'member'],
        'head' => ['member'],
        default => [],
    };
}

/**
 * Enforces invite rank and department scope rules.
 *
 * @param array<string, mixed> $actor
 * @param list<string> $targetDeptIds
 * @return array{ok: bool, error: ?string}
 */
function unitik_validate_invite_permission(array $actor, string $targetRank, array $targetDeptIds): array
{
    if (!unitik_valid_committee_rank($targetRank)) {
        return ['ok' => false, 'error' => 'Invalid committee rank.'];
    }

    $allowedRanks = unitik_invitable_ranks($actor);
    if (!in_array($targetRank, $allowedRanks, true)) {
        return [
            'ok' => false,
            'error' => 'Your position cannot add a ' . unitik_committee_rank_label($targetRank) . '.',
        ];
    }

    if ($targetRank === 'chairperson' || $targetRank === 'director') {
        if (count($targetDeptIds) > 0) {
            return ['ok' => false, 'error' => 'Chairperson and Director are committee-wide and do not take a department.'];
        }
        return ['ok' => true, 'error' => null];
    }

    if ($targetRank === 'vcp' && count($targetDeptIds) < 1) {
        return ['ok' => false, 'error' => 'Assign at least one department to a VCP.'];
    }

    if (($targetRank === 'head' || $targetRank === 'member') && count($targetDeptIds) !== 1) {
        return ['ok' => false, 'error' => 'Select exactly one department for a Head or Member.'];
    }

    $actorRank = (string) ($actor['rank'] ?? '');
    if (empty($actor['is_owner']) && ($actorRank === 'vcp' || $actorRank === 'head')) {
        $ownedDepts = $actor['department_ids'] ?? [];
        foreach ($targetDeptIds as $deptId) {
            if (!in_array($deptId, $ownedDepts, true)) {
                return ['ok' => false, 'error' => 'You can only add people into departments assigned to you.'];
            }
        }
    }

    return ['ok' => true, 'error' => null];
}

/**
 * Validates that every supplied department UUID belongs to the target committee.
 *
 * @param list<string> $deptIds
 * @return list<string>
 */
function unitik_verify_committee_departments(PDO $pdo, string $committeeId, array $deptIds): array
{
    $clean = [];
    foreach ($deptIds as $raw) {
        if (!is_string($raw)) {
            continue;
        }
        $id = strtolower(trim($raw));
        if (!unitik_is_uuid($id)) {
            unitik_json(400, ['ok' => false, 'error' => 'Invalid department id supplied.']);
        }
        if (!in_array($id, $clean, true)) {
            $clean[] = $id;
        }
    }

    if (count($clean) === 0) {
        return [];
    }

    $placeholders = implode(',', array_fill(0, count($clean), '?'));
    $stmt = $pdo->prepare(
        "SELECT id FROM committee_departments WHERE committee_id = ? AND id IN ({$placeholders})"
    );
    $stmt->execute(array_merge([$committeeId], $clean));
    $found = [];
    foreach ($stmt->fetchAll() as $row) {
        if (is_array($row) && isset($row['id'])) {
            $found[] = strtolower((string) $row['id']);
        }
    }

    if (count($found) !== count($clean)) {
        unitik_json(400, ['ok' => false, 'error' => 'One or more selected departments do not belong to this committee.']);
    }

    return $clean;
}

/**
 * Hydrates a single committee (metadata, departments, active roster, presence,
 * legacy invites, and actor capabilities) in a single PostgreSQL round trip.
 *
 * @param array<string, mixed> $user
 * @param array<string, mixed>|null $preResolvedActor
 * @return array<string, mixed>|null
 */
function unitik_hydrate_committee(
    PDO $pdo,
    string $committeeId,
    array $user,
    ?array $preResolvedActor = null
): ?array {
    $stmt = $pdo->prepare(
        "WITH target AS (
            SELECT CAST(:committee_id AS uuid) AS cid
        )
        SELECT
            c.id,
            c.organizer_id,
            c.name,
            c.academic_year,
            c.description,
            c.status,
            c.created_at,
            o.full_name AS organizer_name,
            o.email AS organizer_email,
            o.last_seen_at AS organizer_last_seen_at,
            COALESCE((
                SELECT json_agg(
                    json_build_object(
                        'id', d.id,
                        'name', d.name,
                        'description', d.description,
                        'created_at', d.created_at
                    )
                    ORDER BY d.name ASC
                )
                FROM committee_departments d
                WHERE d.committee_id = c.id
            ), '[]'::json) AS departments_json,
            COALESCE((
                SELECT json_agg(sub_m.m_obj ORDER BY sub_m.joined_at ASC)
                FROM (
                    SELECT
                        cm.joined_at,
                        json_build_object(
                            'id', cm.id,
                            'student_id', cm.student_id,
                            'rank', cm.rank,
                            'position_title', cm.position_title,
                            'joined_at', cm.joined_at,
                            'full_name', s.full_name,
                            'email', s.email,
                            'roll_number', s.roll_number,
                            'is_verified', s.is_verified,
                            'must_change_password', s.must_change_password,
                            'last_seen_at', s.last_seen_at,
                            'department_ids', COALESCE(
                                json_agg(cmd.department_id) FILTER (WHERE cmd.department_id IS NOT NULL),
                                '[]'::json
                            )
                        ) AS m_obj
                    FROM committee_members cm
                    JOIN students s ON s.id = cm.student_id
                    LEFT JOIN committee_member_departments cmd ON cmd.member_id = cm.id
                    WHERE cm.committee_id = c.id AND cm.status = 'active'
                    GROUP BY cm.id, s.id
                ) sub_m
            ), '[]'::json) AS members_json,
            COALESCE((
                SELECT json_agg(
                    json_build_object(
                        'id', ci.id,
                        'email', ci.email,
                        'rank', ci.rank,
                        'position_title', ci.position_title,
                        'department_ids', ci.department_ids,
                        'expires_at', ci.expires_at,
                        'created_at', ci.created_at
                    )
                    ORDER BY ci.created_at DESC
                )
                FROM committee_invites ci
                WHERE ci.committee_id = c.id
                  AND ci.accepted_at IS NULL
                  AND ci.revoked_at IS NULL
                  AND ci.expires_at > CURRENT_TIMESTAMP
            ), '[]'::json) AS invites_json
        FROM committees c
        JOIN target t ON c.id = t.cid
        JOIN organizers o ON o.id = c.organizer_id
        LIMIT 1"
    );
    $stmt->execute(['committee_id' => $committeeId]);
    $cRow = $stmt->fetch();
    if ($cRow === false) {
        return null;
    }

    $departmentsRaw = json_decode((string) ($cRow['departments_json'] ?? '[]'), true);
    $departments = [];
    if (is_array($departmentsRaw)) {
        foreach ($departmentsRaw as $dRow) {
            if (!is_array($dRow)) {
                continue;
            }
            $departments[] = [
                'id' => (string) $dRow['id'],
                'name' => (string) $dRow['name'],
                'description' => isset($dRow['description']) && $dRow['description'] !== null
                    ? (string) $dRow['description']
                    : null,
                'created_at' => (string) $dRow['created_at'],
            ];
        }
    }

    $membersRaw = json_decode((string) ($cRow['members_json'] ?? '[]'), true);
    $members = [];
    $matchedStudentMember = null;
    $userIdLower = strtolower((string) $user['id']);

    if (is_array($membersRaw)) {
        foreach ($membersRaw as $mRow) {
            if (!is_array($mRow)) {
                continue;
            }
            $rank = (string) $mRow['rank'];
            $title = isset($mRow['position_title']) && $mRow['position_title'] !== null
                ? (string) $mRow['position_title']
                : null;
            $mustChange = unitik_to_bool($mRow['must_change_password'] ?? false);
            $lastSeen = isset($mRow['last_seen_at']) && $mRow['last_seen_at'] !== null
                ? (string) $mRow['last_seen_at']
                : null;
            $deptIds = is_array($mRow['department_ids'] ?? null)
                ? array_values(array_map('strval', $mRow['department_ids']))
                : [];

            $memberItem = [
                'id' => (string) $mRow['id'],
                'student_id' => (string) $mRow['student_id'],
                'full_name' => (string) $mRow['full_name'],
                'email' => (string) $mRow['email'],
                'roll_number' => isset($mRow['roll_number']) && $mRow['roll_number'] !== null
                    ? (string) $mRow['roll_number']
                    : null,
                'is_verified' => unitik_to_bool($mRow['is_verified'] ?? false),
                'must_change_password' => $mustChange,
                'onboarding_status' => $mustChange ? 'pending' : 'onboarded',
                'last_seen_at' => $lastSeen,
                'is_online' => unitik_is_recent_online($lastSeen),
                'rank' => $rank,
                'position_title' => $title,
                'display_role' => unitik_committee_rank_label($rank, $title),
                'department_ids' => $deptIds,
                'joined_at' => (string) $mRow['joined_at'],
            ];

            if (strtolower($memberItem['student_id']) === $userIdLower) {
                $matchedStudentMember = $memberItem;
            }
            $members[] = $memberItem;
        }
    }

    $actor = $preResolvedActor;
    if ($actor === null) {
        if ($user['role'] === 'organizer' || $user['role'] === 'admin') {
            $isOwner = strtolower((string) $cRow['organizer_id']) === $userIdLower;
            if ($isOwner) {
                $actor = [
                    'committee_id' => $committeeId,
                    'is_owner' => true,
                    'is_admin' => $user['role'] === 'admin',
                    'kind' => 'organizer',
                    'rank' => 'organizer',
                    'position_title' => 'Teacher-in-Charge',
                    'member_id' => null,
                    'department_ids' => [],
                    'must_change_password' => false,
                ];
            } elseif ($user['role'] === 'admin') {
                $actor = [
                    'committee_id' => $committeeId,
                    'is_owner' => false,
                    'is_admin' => true,
                    'kind' => 'organizer',
                    'rank' => 'admin',
                    'position_title' => 'Super-Admin Audit',
                    'member_id' => null,
                    'department_ids' => [],
                    'must_change_password' => false,
                ];
            } else {
                return null;
            }
        } else {
            if ($matchedStudentMember === null) {
                return null;
            }
            $actor = [
                'committee_id' => $committeeId,
                'is_owner' => false,
                'is_admin' => false,
                'kind' => 'student',
                'rank' => $matchedStudentMember['rank'],
                'position_title' => $matchedStudentMember['position_title'],
                'member_id' => $matchedStudentMember['id'],
                'department_ids' => array_map('strtolower', $matchedStudentMember['department_ids']),
                'must_change_password' => $matchedStudentMember['must_change_password'],
            ];
        }
    }

    usort($members, static function (array $a, array $b): int {
        $diff = unitik_committee_rank_weight($b['rank']) <=> unitik_committee_rank_weight($a['rank']);
        return $diff !== 0 ? $diff : strcasecmp($a['full_name'], $b['full_name']);
    });

    $invitableRanks = unitik_invitable_ranks($actor);
    $pendingInvites = [];
    if (count($invitableRanks) > 0) {
        $invitesRaw = json_decode((string) ($cRow['invites_json'] ?? '[]'), true);
        if (is_array($invitesRaw)) {
            foreach ($invitesRaw as $iRow) {
                if (!is_array($iRow)) {
                    continue;
                }
                $rawDeptField = $iRow['department_ids'] ?? [];
                if (is_string($rawDeptField)) {
                    $rawDeptField = json_decode($rawDeptField, true);
                }
                $deptIds = is_array($rawDeptField) ? array_values(array_map('strval', $rawDeptField)) : [];

                if (empty($actor['is_owner']) && ($actor['rank'] === 'vcp' || $actor['rank'] === 'head')) {
                    $overlap = array_intersect(array_map('strtolower', $deptIds), $actor['department_ids']);
                    if (count($overlap) === 0) {
                        continue;
                    }
                }

                $pendingInvites[] = [
                    'id' => (string) $iRow['id'],
                    'email' => (string) $iRow['email'],
                    'rank' => (string) $iRow['rank'],
                    'position_title' => isset($iRow['position_title']) && $iRow['position_title'] !== null
                        ? (string) $iRow['position_title']
                        : null,
                    'department_ids' => $deptIds,
                    'expires_at' => (string) $iRow['expires_at'],
                    'created_at' => (string) $iRow['created_at'],
                ];
            }
        }
    }

    $orgLastSeen = isset($cRow['organizer_last_seen_at']) && $cRow['organizer_last_seen_at'] !== null
        ? (string) $cRow['organizer_last_seen_at']
        : null;

    return [
        'id' => (string) $cRow['id'],
        'organizer_id' => (string) $cRow['organizer_id'],
        'organizer_name' => (string) $cRow['organizer_name'],
        'organizer_email' => (string) $cRow['organizer_email'],
        'organizer_is_online' => unitik_is_recent_online($orgLastSeen),
        'name' => (string) $cRow['name'],
        'academic_year' => (string) $cRow['academic_year'],
        'description' => $cRow['description'] !== null ? (string) $cRow['description'] : null,
        'status' => (string) $cRow['status'],
        'created_at' => (string) $cRow['created_at'],
        'departments' => $departments,
        'members' => $members,
        'pending_invites' => $pendingInvites,
        'my_role' => [
            'is_owner' => $actor['is_owner'],
            'rank' => $actor['rank'],
            'position_title' => $actor['position_title'],
            'display_role' => unitik_committee_rank_label($actor['rank'], $actor['position_title']),
            'department_ids' => $actor['department_ids'],
            'invitable_ranks' => $invitableRanks,
            'can_manage_committee' => $actor['is_owner'],
            'can_manage_departments' => $actor['is_owner'],
        ],
    ];
}

/**
 * Optional transactional email notification when SMTP is configured.
 *
 * @param list<string> $departmentNames
 * @return array{ok: bool, skipped?: bool, error: ?string}
 */
function unitik_send_committee_invite_email(
    string $toEmail,
    string $committeeName,
    string $academicYear,
    string $rank,
    ?string $positionTitle,
    array $departmentNames,
    string $inviterName,
    string $loginUrl,
    ?string $tempPassword = null
): array {
    if (!unitik_smtp_configured()) {
        return ['ok' => false, 'skipped' => true, 'error' => null];
    }

    $roleLabel = unitik_committee_rank_label($rank, $positionTitle);
    $deptSummary = count($departmentNames) > 0 ? implode(', ', $departmentNames) : 'Committee-Wide';

    $escCommittee = htmlspecialchars($committeeName, ENT_QUOTES, 'UTF-8');
    $escYear = htmlspecialchars($academicYear, ENT_QUOTES, 'UTF-8');
    $escRole = htmlspecialchars($roleLabel, ENT_QUOTES, 'UTF-8');
    $escDepts = htmlspecialchars($deptSummary, ENT_QUOTES, 'UTF-8');
    $escInviter = htmlspecialchars($inviterName, ENT_QUOTES, 'UTF-8');
    $escLink = htmlspecialchars($loginUrl, ENT_QUOTES, 'UTF-8');
    $passBlock = $tempPassword !== null
        ? '<p style="margin:0 0 18px 0;font-family:monospace;font-size:13px;background:#F6F4EF;padding:10px 14px;border:1px solid #111111;"><strong>Temporary Password:</strong> '
            . htmlspecialchars($tempPassword, ENT_QUOTES, 'UTF-8')
            . '</p>'
        : '';

    $htmlBody = <<<HTML
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>UniTik Committee Access · {$escCommittee}</title>
</head>
<body style="margin:0;padding:24px;background-color:#F6F4EF;color:#111111;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background-color:#FFFFFF;border:2px solid #111111;">
    <tr>
      <td style="background-color:#111111;color:#F6F4EF;padding:16px 24px;font-family:monospace;font-size:12px;letter-spacing:2px;text-transform:uppercase;">
        UNITIK COMMITTEE OS &nbsp;·&nbsp; <span style="color:#E63B19;font-weight:bold;">ACCESS READY</span>
      </td>
    </tr>
    <tr>
      <td style="padding:28px 24px;">
        <p style="margin:0 0 8px 0;font-family:monospace;font-size:11px;letter-spacing:1.6px;text-transform:uppercase;color:#555555;">
          {$escYear} &nbsp;·&nbsp; {$escCommittee}
        </p>
        <h1 style="margin:0 0 16px 0;font-size:26px;line-height:1.2;color:#111111;">
          You've been added as {$escRole}.
        </h1>
        <p style="margin:0 0 8px 0;font-size:14px;color:#333333;">
          <strong>Added By:</strong> {$escInviter}
        </p>
        <p style="margin:0 0 18px 0;font-size:14px;color:#333333;">
          <strong>Department Scope:</strong> {$escDepts}
        </p>
        {$passBlock}
        <a href="{$escLink}" style="display:inline-block;background-color:#E63B19;color:#FFFFFF;text-decoration:none;font-family:monospace;font-size:12px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;padding:12px 20px;border:2px solid #111111;">
          SIGN IN TO COMMITTEE DESK &rarr;
        </a>
      </td>
    </tr>
  </table>
</body>
</html>
HTML;

    $textBody = "UNITIK COMMITTEE OS ACCESS\n"
        . "Committee: {$committeeName} ({$academicYear})\n"
        . "Role: {$roleLabel}\n"
        . "Department Scope: {$deptSummary}\n"
        . "Added By: {$inviterName}\n"
        . ($tempPassword !== null ? "Temporary Password: {$tempPassword}\n" : '')
        . "Sign In Link: {$loginUrl}\n";

    $subject = "Committee Access Ready: {$committeeName} ({$roleLabel}) · UniTik";

    return unitik_send_mail($toEmail, $toEmail, $subject, $htmlBody, $textBody);
}