<?php

declare(strict_types=1);

namespace Acme\RatingDemo\Controller;

use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use TYPO3\CMS\Backend\Attribute\AsController;
use TYPO3\CMS\Backend\Template\ModuleTemplateFactory;

#[AsController]
final readonly class ProductController
{
    public function __construct(
        private ModuleTemplateFactory $moduleTemplateFactory,
    ) {}

    public function indexAction(ServerRequestInterface $request): ResponseInterface
    {
        // The "New product" link opens core's edit form (record_edit) with the star rating element
        return $this->moduleTemplateFactory->create($request)->renderResponse('Products/Index');
    }
}
