<?php

declare(strict_types=1);

namespace Acme\WizardFormDemo\Controller;

use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use TYPO3\CMS\Backend\Attribute\AsController;
use TYPO3\CMS\Backend\Template\Components\ButtonBar;
use TYPO3\CMS\Backend\Template\Components\Buttons\LinkButton;
use TYPO3\CMS\Backend\Template\ModuleTemplateFactory;
use TYPO3\CMS\Core\Imaging\IconFactory;
use TYPO3\CMS\Core\Imaging\IconSize;
use TYPO3\CMS\Core\Localization\LanguageService;
use TYPO3\CMS\Core\Page\PageRenderer;
use TYPO3\CMS\Core\Utility\GeneralUtility;

#[AsController]
final readonly class EventController
{
    public function __construct(
        private ModuleTemplateFactory $moduleTemplateFactory,
        private IconFactory $iconFactory,
        private PageRenderer $pageRenderer,
    ) {}

    public function indexAction(ServerRequestInterface $request): ResponseInterface
    {
        // playground/pages/web_wizardformdemo.json: "labelFiles"
        $this->pageRenderer->addInlineLanguageLabelFile('EXT:wizard_form_demo/Resources/Private/Language/locallang.xlf');

        $view = $this->moduleTemplateFactory->create($request);

        // playground/pages/web_wizardformdemo.json: "docHeader.buttons"
        $newButton = GeneralUtility::makeInstance(LinkButton::class)
            ->setHref('#')
            ->setTitle($this->getLanguageService()->sL('LLL:EXT:wizard_form_demo/Resources/Private/Language/locallang.xlf:button.new'))
            ->setIcon($this->iconFactory->getIcon('actions-plus', IconSize::SMALL))
            ->setShowLabelText(true)
            ->setClasses('t3js-wizard-form-demo-new');
        $view->getDocHeaderComponent()->getButtonBar()->addButton($newButton, ButtonBar::BUTTON_POSITION_LEFT, 1);

        // The list loads through the AJAX route wizard_form_demo_list, so it can update after the wizard.
        return $view->renderResponse('Event/Index');
    }

    private function getLanguageService(): LanguageService
    {
        return $GLOBALS['LANG'];
    }
}
