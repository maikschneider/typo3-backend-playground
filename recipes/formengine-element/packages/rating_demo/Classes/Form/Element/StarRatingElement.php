<?php

declare(strict_types=1);

namespace Acme\RatingDemo\Form\Element;

use TYPO3\CMS\Backend\Form\Element\AbstractFormElement;
use TYPO3\CMS\Core\Page\JavaScriptModuleInstruction;
use TYPO3\CMS\Core\Utility\StringUtility;
use TYPO3\CMS\Core\View\ViewFactoryData;
use TYPO3\CMS\Core\View\ViewFactoryInterface;

/**
 * Renders a TCA column with 'renderType' => 'starRating' (registered in ext_localconf.php): label and field
 * information like core elements, then the Fluid template. playground/elements/starRating.json mirrors render().
 */
final class StarRatingElement extends AbstractFormElement
{
    public function __construct(
        private readonly ViewFactoryInterface $viewFactory,
    ) {}

    public function render(): array
    {
        $resultArray = $this->initializeResultArray();
        $parameterArray = $this->data['parameterArray'];
        $fieldId = StringUtility::getUniqueId('formengine-starrating-');

        $fieldInformationResult = $this->renderFieldInformation();
        $resultArray = $this->mergeChildReturnIntoExistingResult($resultArray, $fieldInformationResult, false);

        $view = $this->viewFactory->create(new ViewFactoryData(
            templatePathAndFilename: 'EXT:rating_demo/Resources/Private/Templates/FormEngine/StarRating.html',
            request: $this->data['request'],
        ));
        $view->assignMultiple([
            'id' => $fieldId,
            'name' => $parameterArray['itemFormElName'],
            'value' => (string)$parameterArray['itemFormElValue'],
            'label' => $parameterArray['fieldConf']['label'] ?? '',
            'config' => $parameterArray['fieldConf']['config'],
        ]);

        $resultArray['html'] = $this->renderLabel($fieldId)
            . '<div class="formengine-field-item t3js-formengine-field-item">'
            . $fieldInformationResult['html']
            . $view->render()
            . '</div>';
        $resultArray['javaScriptModules'][] = JavaScriptModuleInstruction::create('@acme/rating-demo/star-rating.js');
        $resultArray['additionalInlineLanguageLabelFiles'][] = 'EXT:rating_demo/Resources/Private/Language/locallang.xlf';
        return $resultArray;
    }
}
