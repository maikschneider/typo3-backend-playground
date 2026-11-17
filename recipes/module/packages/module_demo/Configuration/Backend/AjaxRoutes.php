<?php

use Acme\ModuleDemo\Controller\ImportAjaxController;

return [
    'module_demo_create' => [
        'path' => '/module-demo/create',
        'target' => ImportAjaxController::class . '::createAction',
    ],
    'module_demo_delete' => [
        'path' => '/module-demo/delete',
        'target' => ImportAjaxController::class . '::deleteAction',
    ],
];
