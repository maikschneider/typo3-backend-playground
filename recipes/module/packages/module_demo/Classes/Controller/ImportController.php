<?php

declare(strict_types=1);

namespace Acme\ModuleDemo\Controller;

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
use TYPO3\CMS\Core\Type\ContextualFeedbackSeverity;
use TYPO3\CMS\Core\Utility\GeneralUtility;

#[AsController]
final readonly class ImportController
{
    private const LABELS = 'LLL:EXT:module_demo/Resources/Private/Language/locallang.xlf:';

    public function __construct(
        private ModuleTemplateFactory $moduleTemplateFactory,
        private IconFactory $iconFactory,
        private PageRenderer $pageRenderer,
    ) {}

    public function indexAction(ServerRequestInterface $request): ResponseInterface
    {
        // playground/pages/web_moduledemo.json: "labelFiles"
        $this->pageRenderer->addInlineLanguageLabelFile('EXT:module_demo/Resources/Private/Language/locallang.xlf');

        $view = $this->moduleTemplateFactory->create($request);

        // playground/pages/web_moduledemo.json: "docHeader.buttons", one block per button.
        // `new LinkButton()` via makeInstance works in 13 and 14 (ButtonBar::makeLinkButton() is deprecated in 14).
        $buttonBar = $view->getDocHeaderComponent()->getButtonBar();
        $newButton = GeneralUtility::makeInstance(LinkButton::class)
            ->setHref('#')
            ->setTitle($this->translate('button.new'))
            ->setIcon($this->iconFactory->getIcon('actions-plus', IconSize::SMALL))
            ->setShowLabelText(true)
            ->setClasses('t3js-module-demo-new');
        $buttonBar->addButton($newButton, ButtonBar::BUTTON_POSITION_LEFT, 1);
        $deleteFailedButton = GeneralUtility::makeInstance(LinkButton::class)
            ->setHref('#')
            ->setTitle($this->translate('button.deleteFailed'))
            ->setIcon($this->iconFactory->getIcon('actions-delete', IconSize::SMALL))
            ->setClasses('t3js-module-demo-delete-failed');
        $buttonBar->addButton($deleteFailedButton, ButtonBar::BUTTON_POSITION_LEFT, 2);

        // playground/pages/web_moduledemo.json: "flashMessages"
        $view->addFlashMessage(
            $this->translate('flash.scheduled.message'),
            $this->translate('flash.scheduled.title'),
            ContextualFeedbackSeverity::INFO,
            false,
        );
        $view->addFlashMessage(
            $this->translate('flash.failed.message'),
            $this->translate('flash.failed.title'),
            ContextualFeedbackSeverity::WARNING,
            false,
        );

        // playground/pages/web_moduledemo.json: "variables"
        $view->assign('imports', [
            ['uid' => 1, 'title' => 'Product catalogue', 'source' => 'ERP (REST)', 'status' => 'ok', 'lastRun' => '2026-11-16 22:00'],
            ['uid' => 2, 'title' => 'Store locations', 'source' => 'Google Sheets', 'status' => 'warning', 'lastRun' => '2026-11-16 22:04'],
            ['uid' => 3, 'title' => 'Legacy newsletter', 'source' => 'CSV upload', 'status' => 'error', 'lastRun' => '2026-11-16 22:07'],
        ]);
        return $view->renderResponse('Imports/Index');
    }

    private function translate(string $key): string
    {
        return $this->getLanguageService()->sL(self::LABELS . $key);
    }

    private function getLanguageService(): LanguageService
    {
        return $GLOBALS['LANG'];
    }
}
