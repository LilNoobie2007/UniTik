<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

$body = unitik_bootstrap(true, true);
unitik_require_method('POST');

$action = isset($body['action']) && is_string($body['action']) ? strtolower(trim($body['action'])) : 'create';
$committeeId = isset($body['committee_id']) && is_string($body['committee_id'])
    ? strtolower(trim($body['committee_id']))
    : '';

if (!in_array($action, ['create', 'update', 'delete'], true)) {
    unitik_json(400, ['ok' => false, 'error' => 'Action must be create, update, or delete.']);
}
if (!unitik_is_uuid($committeeId)) {
    unitik_json(400, ['ok' => false, 'error' => 'A valid committee_id is required.']);
}

try {
    $user = unitik_require_planner();
    $pdo = db();

    $actor = unitik_committee_actor($pdo, $user, $committeeId);
    if ($actor === null || !$actor['is_owner']) {
        unitik_json(403, ['ok' => false, 'error' => 'Only the owning Teacher-in-Charge can manage departments.']);
    }

    if ($action === 'delete') {
        $deptId = isset($body['department_id']) && is_string($body['department_id'])
            ? strtolower(trim($body['department_id']))
            : '';
        if (!unitik_is_uuid($deptId)) {
            unitik_json(400, ['ok' => false, 'error' => 'A valid department_id is required.']);
        }

        $del = $pdo->prepare(
            'DELETE FROM committee_departments WHERE id = :id AND committee_id = :committee_id'
        );
        $del->execute([
            'id' => $deptId,
            'committee_id' => $committeeId,
        ]);

        unitik_json(200, [
            'ok' => true,
            'committee' => unitik_hydrate_committee($pdo, $committeeId, $user),
        ]);
    }

    $name = isset($body['name']) && is_string($body['name']) ? trim($body['name']) : '';
    $description = isset($body['description']) && is_string($body['description'])
        ? trim($body['description'])
        : '';

    $nameLen = function_exists('mb_strlen') ? mb_strlen($name) : strlen($name);
    if ($name === '' || $nameLen > 100) {
        unitik_json(400, ['ok' => false, 'error' => 'Department name must be 1–100 characters.']);
    }

    if ($action === 'update') {
        $deptId = isset($body['department_id']) && is_string($body['department_id'])
            ? strtolower(trim($body['department_id']))
            : '';
        if (!unitik_is_uuid($deptId)) {
            unitik_json(400, ['ok' => false, 'error' => 'A valid department_id is required.']);
        }

        $upd = $pdo->prepare(
            'UPDATE committee_departments
             SET name = :name, description = :description
             WHERE id = :id AND committee_id = :committee_id'
        );
        $upd->execute([
            'name' => $name,
            'description' => $description !== '' ? $description : null,
            'id' => $deptId,
            'committee_id' => $committeeId,
        ]);

        unitik_json(200, [
            'ok' => true,
            'committee' => unitik_hydrate_committee($pdo, $committeeId, $user),
        ]);
    }

    $ins = $pdo->prepare(
        'INSERT INTO committee_departments (id, committee_id, name, description)
         VALUES (gen_random_uuid(), :committee_id, :name, :description)'
    );
    $ins->execute([
        'committee_id' => $committeeId,
        'name' => $name,
        'description' => $description !== '' ? $description : null,
    ]);

    unitik_json(201, [
        'ok' => true,
        'committee' => unitik_hydrate_committee($pdo, $committeeId, $user),
    ]);
} catch (PDOException $e) {
    if ((string) $e->getCode() === '23505') {
        unitik_json(409, ['ok' => false, 'error' => 'A department with that name already exists in this committee.']);
    }
    unitik_json(500, ['ok' => false, 'error' => 'Department update failed.']);
} catch (RuntimeException) {
    unitik_json(500, ['ok' => false, 'error' => 'Database connection failed.']);
}