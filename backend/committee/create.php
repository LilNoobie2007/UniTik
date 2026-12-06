<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

$body = unitik_bootstrap(true, true);
unitik_require_method('POST');

$action = isset($body['action']) && is_string($body['action']) ? strtolower(trim($body['action'])) : 'create';
if (!in_array($action, ['create', 'update', 'archive'], true)) {
    unitik_json(400, ['ok' => false, 'error' => 'Action must be create, update, or archive.']);
}

$pdo = null;

try {
    $user = unitik_require_planner();
    $pdo = db();

    if ($action === 'archive') {
        $committeeId = isset($body['committee_id']) && is_string($body['committee_id'])
            ? strtolower(trim($body['committee_id']))
            : '';
        if (!unitik_is_uuid($committeeId)) {
            unitik_json(400, ['ok' => false, 'error' => 'A valid committee_id is required.']);
        }
        $actor = unitik_committee_actor($pdo, $user, $committeeId);
        if ($actor === null || !$actor['is_owner']) {
            unitik_json(403, ['ok' => false, 'error' => 'Only the owning Teacher-in-Charge can archive this committee.']);
        }

        $stmt = $pdo->prepare("UPDATE committees SET status = 'archived' WHERE id = :id");
        $stmt->execute(['id' => $committeeId]);
        unitik_json(200, ['ok' => true]);
    }

    $name = isset($body['name']) && is_string($body['name']) ? trim($body['name']) : '';
    $academicYear = isset($body['academic_year']) && is_string($body['academic_year'])
        ? trim($body['academic_year'])
        : '2026-27';
    $description = isset($body['description']) && is_string($body['description'])
        ? trim($body['description'])
        : '';

    $nameLen = function_exists('mb_strlen') ? mb_strlen($name) : strlen($name);
    if ($name === '' || $nameLen > 120) {
        unitik_json(400, ['ok' => false, 'error' => 'Committee name must be 1–120 characters.']);
    }
    if ($academicYear === '' || strlen($academicYear) > 30) {
        unitik_json(400, ['ok' => false, 'error' => 'Academic year must be 1–30 characters.']);
    }
    if (strlen($description) > 2000) {
        unitik_json(400, ['ok' => false, 'error' => 'Description must be 2000 characters or fewer.']);
    }

    if ($action === 'update') {
        $committeeId = isset($body['committee_id']) && is_string($body['committee_id'])
            ? strtolower(trim($body['committee_id']))
            : '';
        if (!unitik_is_uuid($committeeId)) {
            unitik_json(400, ['ok' => false, 'error' => 'A valid committee_id is required.']);
        }
        $actor = unitik_committee_actor($pdo, $user, $committeeId);
        if ($actor === null || !$actor['is_owner']) {
            unitik_json(403, ['ok' => false, 'error' => 'Only the owning Teacher-in-Charge can edit this committee.']);
        }

        $upd = $pdo->prepare(
            'UPDATE committees
             SET name = :name, academic_year = :academic_year, description = :description
             WHERE id = :id'
        );
        $upd->execute([
            'name' => $name,
            'academic_year' => $academicYear,
            'description' => $description !== '' ? $description : null,
            'id' => $committeeId,
        ]);

        unitik_json(200, [
            'ok' => true,
            'committee' => unitik_hydrate_committee($pdo, $committeeId, $user),
        ]);
    }

    // Create committee + optional initial department list in one transaction
    $seedDepartments = [];
    if (isset($body['departments']) && is_array($body['departments'])) {
        foreach ($body['departments'] as $rawDept) {
            if (!is_string($rawDept)) {
                continue;
            }
            $deptName = trim($rawDept);
            if ($deptName !== '' && strlen($deptName) <= 100 && !in_array($deptName, $seedDepartments, true)) {
                $seedDepartments[] = $deptName;
            }
        }
    }

    $pdo->beginTransaction();

    $ins = $pdo->prepare(
        "INSERT INTO committees (id, organizer_id, name, academic_year, description, status)
         VALUES (gen_random_uuid(), :organizer_id, :name, :academic_year, :description, 'active')
         RETURNING id"
    );
    $ins->execute([
        'organizer_id' => $user['id'],
        'name' => $name,
        'academic_year' => $academicYear,
        'description' => $description !== '' ? $description : null,
    ]);
    $created = $ins->fetch();
    if ($created === false) {
        $pdo->rollBack();
        unitik_json(500, ['ok' => false, 'error' => 'Committee could not be created.']);
    }

    $committeeId = (string) $created['id'];

    if (count($seedDepartments) > 0) {
        $deptIns = $pdo->prepare(
            'INSERT INTO committee_departments (id, committee_id, name)
             VALUES (gen_random_uuid(), :committee_id, :name)
             ON CONFLICT (committee_id, name) DO NOTHING'
        );
        foreach (array_slice($seedDepartments, 0, 30) as $deptName) {
            $deptIns->execute([
                'committee_id' => $committeeId,
                'name' => $deptName,
            ]);
        }
    }

    $pdo->commit();

    unitik_json(201, [
        'ok' => true,
        'committee' => unitik_hydrate_committee($pdo, $committeeId, $user),
    ]);
} catch (PDOException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Committee operation failed.']);
} catch (RuntimeException) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}