<?php

use Acme\EventPlanner\Controller\EventAjaxController;

return [
    'event_planner_list' => [
        'path' => '/event-planner/list',
        'target' => EventAjaxController::class . '::listAction',
    ],
    'event_planner_create' => [
        'path' => '/event-planner/create',
        'target' => EventAjaxController::class . '::createAction',
    ],
];
