<?php

use Acme\WizardFormDemo\Controller\EventAjaxController;

return [
    'wizard_form_demo_list' => [
        'path' => '/wizard-form-demo/list',
        'target' => EventAjaxController::class . '::listAction',
    ],
    'wizard_form_demo_create' => [
        'path' => '/wizard-form-demo/create',
        'target' => EventAjaxController::class . '::createAction',
    ],
];
