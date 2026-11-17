<?php

use Acme\LitElementDemo\Controller\ChecklistAjaxController;

return [
    'lit_element_demo_toggle' => [
        'path' => '/lit-element-demo/toggle',
        'target' => ChecklistAjaxController::class . '::toggleAction',
    ],
];
