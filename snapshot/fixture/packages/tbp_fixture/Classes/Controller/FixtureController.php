<?php

declare(strict_types=1);

namespace Tbp\Fixture\Controller;

use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use TYPO3\CMS\Backend\Attribute\AsController;
use TYPO3\CMS\Backend\Template\Components\ButtonBar;
use TYPO3\CMS\Backend\Template\Components\Buttons\DropDown\DropDownDivider;
use TYPO3\CMS\Backend\Template\Components\Buttons\DropDown\DropDownHeader;
use TYPO3\CMS\Backend\Template\Components\Buttons\DropDown\DropDownItem;
use TYPO3\CMS\Backend\Template\Components\Buttons\DropDown\DropDownRadio;
use TYPO3\CMS\Backend\Template\Components\Buttons\DropDown\DropDownToggle;
use TYPO3\CMS\Backend\Template\Components\Buttons\DropDownButton;
use TYPO3\CMS\Backend\Template\Components\Buttons\FullyRenderedButton;
use TYPO3\CMS\Backend\Template\Components\Buttons\GenericButton;
use TYPO3\CMS\Backend\Template\Components\Buttons\InputButton;
use TYPO3\CMS\Backend\Template\Components\Buttons\LinkButton;
use TYPO3\CMS\Backend\Template\ModuleTemplateFactory;
use TYPO3\CMS\Core\Imaging\IconFactory;
use TYPO3\CMS\Core\Imaging\IconSize;
use TYPO3\CMS\Core\Localization\LanguageService;
use TYPO3\CMS\Core\Type\ContextualFeedbackSeverity;
use TYPO3\CMS\Core\Utility\GeneralUtility;

/**
 * Contract fixture of the snapshot job: one docheader button of every type the playground renders, flash
 * messages of every severity and `core:icon` samples. Every block corresponds to one entry of
 * playground/pages/web_tbpfixture.json; the contract tests compare both renderings.
 */
#[AsController]
final readonly class FixtureController
{
    private const LABELS = 'LLL:EXT:tbp_fixture/Resources/Private/Language/locallang.xlf:';

    public function __construct(
        private ModuleTemplateFactory $moduleTemplateFactory,
        private IconFactory $iconFactory,
    ) {}

    public function indexAction(ServerRequestInterface $request): ResponseInterface
    {
        $view = $this->moduleTemplateFactory->create($request);
        $buttonBar = $view->getDocHeaderComponent()->getButtonBar();

        // docHeader.buttons[0]: link, label shown, extra classes
        $buttonBar->addButton(
            GeneralUtility::makeInstance(LinkButton::class)
                ->setHref('#new')
                ->setTitle($this->translate('button.new'))
                ->setIcon($this->icon('actions-plus'))
                ->setShowLabelText(true)
                ->setClasses('t3js-fixture-new'),
            ButtonBar::BUTTON_POSITION_LEFT,
            1
        );
        // docHeader.buttons[1]: disabled link with data attributes
        $buttonBar->addButton(
            GeneralUtility::makeInstance(LinkButton::class)
                ->setHref('#edit')
                ->setTitle('Edit "selection" <all>')
                ->setIcon($this->icon('actions-open'))
                ->setDataAttributes(['action' => 'edit', 'uid' => '42'])
                ->setDisabled(true),
            ButtonBar::BUTTON_POSITION_LEFT,
            1
        );
        // docHeader.buttons[2]: input bound to a form
        $buttonBar->addButton(
            GeneralUtility::makeInstance(InputButton::class)
                ->setName('_savedok')
                ->setValue('1')
                ->setForm('fixture-form')
                ->setTitle($this->translate('button.save'))
                ->setIcon($this->icon('actions-document-save'))
                ->setShowLabelText(true),
            ButtonBar::BUTTON_POSITION_LEFT,
            2
        );
        // docHeader.buttons[3]: disabled input with data attributes
        $buttonBar->addButton(
            GeneralUtility::makeInstance(InputButton::class)
                ->setName('_saveandclosedok')
                ->setValue('1')
                ->setTitle('Save and close')
                ->setIcon($this->icon('actions-document-save-close'))
                ->setDataAttributes(['close' => 'true'])
                ->setDisabled(true),
            ButtonBar::BUTTON_POSITION_LEFT,
            2
        );
        // docHeader.buttons[4]: generic button with attributes
        $buttonBar->addButton(
            GeneralUtility::makeInstance(GenericButton::class)
                ->setTag('button')
                ->setLabel('Preview')
                ->setTitle('Open the preview')
                ->setIcon($this->icon('actions-view'))
                ->setShowLabelText(true)
                ->setClasses('t3js-fixture-preview')
                ->setAttributes(['data-dispatch-action' => 'TYPO3.WindowManager.localOpen', 'aria-haspopup' => 'dialog']),
            ButtonBar::BUTTON_POSITION_LEFT,
            3
        );
        // docHeader.buttons[5]: generic link
        $buttonBar->addButton(
            GeneralUtility::makeInstance(GenericButton::class)
                ->setTag('a')
                ->setHref('#history')
                ->setLabel('History')
                ->setIcon($this->icon('actions-history')),
            ButtonBar::BUTTON_POSITION_LEFT,
            3
        );
        // docHeader.buttons[6]: dropdown with every item type, label shown
        $buttonBar->addButton(
            GeneralUtility::makeInstance(DropDownButton::class)
                ->setLabel('View')
                ->setIcon($this->icon('actions-menu'))
                ->setShowLabelText(true)
                ->addItem(GeneralUtility::makeInstance(DropDownHeader::class)->setLabel('Layout'))
                ->addItem(
                    GeneralUtility::makeInstance(DropDownRadio::class)
                        ->setHref('#layout-list')
                        ->setLabel('List')
                        ->setIcon($this->icon('actions-viewmode-list'))
                        ->setActive(true)
                )
                ->addItem(
                    GeneralUtility::makeInstance(DropDownRadio::class)
                        ->setHref('#layout-tiles')
                        ->setLabel('Tiles')
                        ->setIcon($this->icon('actions-viewmode-tiles'))
                )
                ->addItem(GeneralUtility::makeInstance(DropDownDivider::class))
                ->addItem(
                    GeneralUtility::makeInstance(DropDownToggle::class)
                        ->setHref('#thumbnails')
                        ->setLabel('Thumbnails')
                        ->setActive(true)
                )
                ->addItem(
                    GeneralUtility::makeInstance(DropDownToggle::class)
                        ->setHref('#clipboard')
                        ->setLabel('Clipboard')
                        ->setIcon($this->icon('actions-clipboard'))
                )
                ->addItem(GeneralUtility::makeInstance(DropDownDivider::class))
                ->addItem(
                    GeneralUtility::makeInstance(DropDownItem::class)
                        ->setHref('#export')
                        ->setLabel('Export')
                        ->setTitle('Export as CSV')
                        ->setIcon($this->icon('actions-download'))
                        ->setAttributes(['data-format' => 'csv'])
                ),
            ButtonBar::BUTTON_POSITION_RIGHT,
            1
        );
        // docHeader.buttons[7]: dropdown, icon only, disabled
        $buttonBar->addButton(
            GeneralUtility::makeInstance(DropDownButton::class)
                ->setLabel('More')
                ->setTitle('More actions')
                ->setIcon($this->icon('actions-menu-alternative'))
                ->setDisabled(true)
                ->addItem(GeneralUtility::makeInstance(DropDownItem::class)->setHref('#info')->setLabel('Info')),
            ButtonBar::BUTTON_POSITION_RIGHT,
            1
        );
        // docHeader.buttons[8]: fully rendered
        $buttonBar->addButton(
            GeneralUtility::makeInstance(FullyRenderedButton::class)
                ->setHtmlSource('<span class="badge badge-success">Live</span>'),
            ButtonBar::BUTTON_POSITION_RIGHT,
            2
        );

        // flashMessages, one per severity; the notice has no title
        $view->addFlashMessage('A notice without title.', '', ContextualFeedbackSeverity::NOTICE, false);
        $view->addFlashMessage($this->translate('flash.info'), 'Info', ContextualFeedbackSeverity::INFO, false);
        $view->addFlashMessage('Saved.', 'OK', ContextualFeedbackSeverity::OK, false);
        $view->addFlashMessage('Check <this> & that.', 'Warning', ContextualFeedbackSeverity::WARNING, false);
        $view->addFlashMessage('Something failed.', 'Error', ContextualFeedbackSeverity::ERROR, false);

        // variables
        $view->assign('records', [
            ['uid' => 1, 'title' => 'First'],
            ['uid' => 2, 'title' => 'Second & last'],
        ]);
        return $view->renderResponse('Fixture/Index');
    }

    private function icon(string $identifier)
    {
        return $this->iconFactory->getIcon($identifier, IconSize::SMALL);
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
