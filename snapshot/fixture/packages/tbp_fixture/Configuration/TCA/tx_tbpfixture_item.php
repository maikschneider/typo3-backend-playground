<?php

// Contract fixture of the edit-form compose (PLAN.md 5.3): one field of every type compose supports, on two tabs.
// The snapshot job records its "new" and "edit" forms; the contract tests compose the same table in the playground.
return [
    'ctrl' => [
        'title' => 'LLL:EXT:tbp_fixture/Resources/Private/Language/locallang_db.xlf:item',
        'label' => 'title',
        'rootLevel' => -1,
        'iconfile' => 'EXT:tbp_fixture/Resources/Public/Icons/Extension.svg',
    ],
    'columns' => [
        'title' => [
            'label' => 'LLL:EXT:tbp_fixture/Resources/Private/Language/locallang_db.xlf:item.title',
            'description' => 'LLL:EXT:tbp_fixture/Resources/Private/Language/locallang_db.xlf:item.title.description',
            'config' => [
                'type' => 'input',
                'max' => 100,
                'required' => true,
            ],
        ],
        'description' => [
            'label' => 'LLL:EXT:tbp_fixture/Resources/Private/Language/locallang_db.xlf:item.description',
            'config' => [
                'type' => 'text',
            ],
        ],
        'featured' => [
            'label' => 'LLL:EXT:tbp_fixture/Resources/Private/Language/locallang_db.xlf:item.featured',
            'config' => [
                'type' => 'check',
                'renderType' => 'checkboxToggle',
            ],
        ],
        'category' => [
            'label' => 'LLL:EXT:tbp_fixture/Resources/Private/Language/locallang_db.xlf:item.category',
            'config' => [
                'type' => 'select',
                'renderType' => 'selectSingle',
                'items' => [
                    ['label' => 'LLL:EXT:tbp_fixture/Resources/Private/Language/locallang_db.xlf:item.category.none', 'value' => ''],
                    ['label' => 'LLL:EXT:tbp_fixture/Resources/Private/Language/locallang_db.xlf:item.category.news', 'value' => 'news'],
                    ['label' => 'LLL:EXT:tbp_fixture/Resources/Private/Language/locallang_db.xlf:item.category.event', 'value' => 'event'],
                ],
            ],
        ],
        'release' => [
            'label' => 'LLL:EXT:tbp_fixture/Resources/Private/Language/locallang_db.xlf:item.release',
            'config' => [
                'type' => 'datetime',
                'format' => 'date',
            ],
        ],
        'link' => [
            'label' => 'LLL:EXT:tbp_fixture/Resources/Private/Language/locallang_db.xlf:item.link',
            'config' => [
                'type' => 'link',
                'allowedTypes' => ['page', 'url'],
            ],
        ],
    ],
    'types' => [
        '0' => [
            'showitem' => '--div--;LLL:EXT:tbp_fixture/Resources/Private/Language/locallang_db.xlf:tab.general, title, description, featured, --div--;LLL:EXT:tbp_fixture/Resources/Private/Language/locallang_db.xlf:tab.details, category, release, link',
        ],
    ],
];
