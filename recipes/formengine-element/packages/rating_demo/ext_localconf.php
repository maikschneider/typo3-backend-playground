<?php

use Acme\RatingDemo\Form\Element\StarRatingElement;

defined('TYPO3') or die();

// TCA columns with 'renderType' => 'starRating' render with this element
$GLOBALS['TYPO3_CONF_VARS']['SYS']['formEngine']['nodeRegistry'][1795000000] = [
    'nodeName' => 'starRating',
    'priority' => 40,
    'class' => StarRatingElement::class,
];
