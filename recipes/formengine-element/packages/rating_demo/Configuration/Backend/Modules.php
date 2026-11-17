<?php

use Acme\RatingDemo\Controller\ProductController;

return [
    'web_ratingdemo' => [
        'parent' => 'web',
        'access' => 'user',
        'path' => '/module/web/rating-demo',
        'iconIdentifier' => 'module-rating-demo',
        'labels' => 'LLL:EXT:rating_demo/Resources/Private/Language/locallang_mod.xlf',
        'inheritNavigationComponentFromMainModule' => false,
        'routes' => [
            '_default' => [
                'target' => ProductController::class . '::indexAction',
            ],
        ],
    ],
];
