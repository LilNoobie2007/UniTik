<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

$body = unitik_bootstrap(true, true);
unitik_require_method('POST');

$action = isset($body['action']) && is_string($body['action']) ? strtolower(trim($body['action'])) : '';
$memberId = isset($body['member_id']) && is_string($body['member_id'])
    ? strtolower(trim($body['member_id']))
    : '';

if ($action !== 'remove' && $action !== 'update') {
    unitik_json(400, ['ok' => false, 'error' => 'Action must be update or remove.']);
}
if (!unitik_is_uuid($memberId)) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid member_id is required.']);
}

$pdo = null;

try {
    $user = unitik_require_user();
    $pdo = db();

    $stmt = $pdo->prepare(
        "SELECT id, committee_id, student_id, rank, position_title
         FROM committee_members
         WHERE id = :id AND status = 'active'
         LIMIT 1"
    );
    $stmt->execute(['id' => $memberId]);
    $target = $stmt->fetch();
    if ($target === false) {
        unitik_json(404, ['ok' => false, 'error' => 'Active committee member not found.']);
    }

    $committeeId = (string) $target['committee_id'];
    $actor = unitik_committee_actor($pdo, $user, $committeeId);
    if ($actor === null) {
        unitik_json(403, ['ok' => false, 'error' => 'You do not have access to this committee.']);
    }

    $tdStmt = $pdo->prepare('SELECT department_id FROM committee_member_departments WHERE member_id = :id');
    $tdStmt->execute(['id' => $memberId]);
    $targetDeptIds = [];
    foreach ($tdStmt->fetchAll() as $tdRow) {
        if (is_array($tdRow) && isset($tdRow['department_id'])) {
            $targetDeptIds[] = strtolower((string) $tdRow['department_id']);
        }
    }

    if (!$actor['is_owner']) {
        if ($actor['member_id'] === $memberId) {
            unitik_json(403, ['ok' => false, 'error' => 'You cannot modify or remove your own committee seat.']);
        }
        if (unitik_committee_rank_weight($actor['rank']) <= unitik_committee_rank_weight((string) $target['rank'])) {
            unitik_json(403, ['ok' => false, 'error' => 'You can only manage members below your rank.']);
        }
        if (($actor['rank'] === 'vcp' || $actor['rank'] === 'head')
            && count(array_intersect($targetDeptIds, $actor['department_ids'])) === 0) {
            unitik_json(403, ['ok' => false, 'error' => 'You can only manage members in your assigned departments.']);
        }
    }

    $pdo->beginTransaction();

    if ($action === 'remove') {
        $delDepts = $pdo->prepare('DELETE FROM committee_member_departments WHERE member_id = :id');
        $delDepts->execute(['id' => $memberId]);

        $rm = $pdo->prepare("UPDATE committee_members SET status = 'removed' WHERE id = :id");
        $rm->execute(['id' => $memberId]);

        $pdo->commit();

        unitik_json(200, [
            'ok' => true,
            'committee' => unitik_hydrate_committee($pdo, $committeeId, $user),
        ]);
    }

    $newRank = isset($body['rank']) && is_string($body['rank'])
        ? strtolower(trim($body['rank']))
        : (string) $target['rank'];
    $newTitle = isset($body['position_title']) && is_string($body['position_title'])
        ? trim($body['position_title'])
        : '';
    $rawDeptIds = isset($body['department_ids']) && is_array($body['department_ids'])
        ? $body['department_ids']
        : $targetDeptIds;

    if (strlen($newTitle) > 100) {
        $pdo->rollBack();
        unitik_json(400, ['ok' => false, 'error' => 'Position title must be 100 characters or fewer.']);
    }

    $validDeptIds = unitik_verify_committee_departments($pdo, $committeeId, $rawDeptIds);
    $perm = unitik_validate_invite_permission($actor, $newRank, $validDeptIds);
    if (!$perm['ok']) {
        $pdo->rollBack();
        unitik_json(403, ['ok' => false, 'error' => $perm['error'] ?? 'Not permitted to assign that role.']);
    }

    $upd = $pdo->prepare(
        'UPDATE committee_members
         SET rank = :rank, position_title = :position_title
         WHERE id = :id'
    );
    $upd->execute([
        'rank' => $newRank,
        'position_title' => $newTitle !== '' ? $newTitle : null,
        'id' => $memberId,
    ]);

    $clearDepts = $pdo->prepare('DELETE FROM committee_member_departments WHERE member_id = :id');
    $clearDepts->execute(['id' => $memberId]);

    if (count($validDeptIds) > 0) {
        $insDept = $pdo->prepare(
            'INSERT INTO committee_member_departments (member_id, department_id)
             VALUES (:member_id, :department_id)
             ON CONFLICT DO NOTHING'
        );
        foreach ($validDeptIds as $deptId) {
            $insDept->execute([
                'member_id' => $memberId,
                'department_id' => $deptId,
            ]);
        }
    }

    $pdo->commit();

    unitik_json(200, [
        'ok' => true,
        'committee' => unitik_hydrate_committee($pdo, $committeeId, $user),
    ]);
} catch (PDOException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Member update failed.']);
} catch (RuntimeException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}