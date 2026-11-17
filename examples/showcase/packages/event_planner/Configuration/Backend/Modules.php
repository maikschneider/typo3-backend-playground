<?php

use Acme\EventPlanner\Controller\EventController;

return [
    'web_eventplanner' => [
        'parent' => 'web',
        'access' => 'user',
        'path' => '/module/web/event-planner',
        'iconIdentifier' => 'module-event-planner',
        'labels' => 'LLL:EXT:event_planner/Resources/Private/Language/locallang_mod.xlf',
        'routes' => [
            '_default' => [
                'target' => EventController::class . '::indexAction',
            ],
        ],
    ],
];
