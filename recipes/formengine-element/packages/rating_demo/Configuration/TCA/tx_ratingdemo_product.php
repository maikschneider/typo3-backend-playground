<?php

return [
    'ctrl' => [
        'title' => 'LLL:EXT:rating_demo/Resources/Private/Language/locallang_db.xlf:product',
        'label' => 'title',
        'rootLevel' => -1,
        'iconfile' => 'EXT:rating_demo/Resources/Public/Icons/Extension.svg',
    ],
    'columns' => [
        'title' => [
            'label' => 'LLL:EXT:rating_demo/Resources/Private/Language/locallang_db.xlf:product.title',
            'config' => [
                'type' => 'input',
                'max' => 100,
                'required' => true,
            ],
        ],
        'rating' => [
            'label' => 'LLL:EXT:rating_demo/Resources/Private/Language/locallang_db.xlf:product.rating',
            'description' => 'LLL:EXT:rating_demo/Resources/Private/Language/locallang_db.xlf:product.rating.description',
            'config' => [
                'type' => 'number',
                'renderType' => 'starRating',
                'range' => ['lower' => 0, 'upper' => 5],
                'default' => 0,
            ],
        ],
        'description' => [
            'label' => 'LLL:EXT:rating_demo/Resources/Private/Language/locallang_db.xlf:product.description',
            'config' => [
                'type' => 'text',
            ],
        ],
        'category' => [
            'label' => 'LLL:EXT:rating_demo/Resources/Private/Language/locallang_db.xlf:product.category',
            'config' => [
                'type' => 'select',
                'renderType' => 'selectSingle',
                'items' => [
                    ['label' => 'LLL:EXT:rating_demo/Resources/Private/Language/locallang_db.xlf:product.category.none', 'value' => ''],
                    ['label' => 'LLL:EXT:rating_demo/Resources/Private/Language/locallang_db.xlf:product.category.hardware', 'value' => 'hardware'],
                    ['label' => 'LLL:EXT:rating_demo/Resources/Private/Language/locallang_db.xlf:product.category.software', 'value' => 'software'],
                ],
            ],
        ],
        'release' => [
            'label' => 'LLL:EXT:rating_demo/Resources/Private/Language/locallang_db.xlf:product.release',
            'config' => [
                'type' => 'datetime',
                'format' => 'date',
            ],
        ],
        'featured' => [
            'label' => 'LLL:EXT:rating_demo/Resources/Private/Language/locallang_db.xlf:product.featured',
            'config' => [
                'type' => 'check',
                'renderType' => 'checkboxToggle',
            ],
        ],
    ],
    'types' => [
        '0' => [
            'showitem' => '--div--;LLL:EXT:rating_demo/Resources/Private/Language/locallang_db.xlf:tab.general, title, rating, description, --div--;LLL:EXT:rating_demo/Resources/Private/Language/locallang_db.xlf:tab.details, category, release, featured',
        ],
    ],
];
