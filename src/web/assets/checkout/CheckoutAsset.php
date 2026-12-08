<?php
/**
 * @link https://craftcms.com/
 * @copyright Copyright (c) Pixel & Tonic, Inc.
 * @license MIT
 */

namespace craft\commerce\stripe\web\assets\checkout;

use Craft;
use craft\web\AssetBundle;

/**
 * Holds the Payment Intents gateway’s module for Commerce’s hosted checkout.
 *
 * @since 5.3.0
 */
class CheckoutAsset extends AssetBundle
{
    /**
     * @inheritdoc
     */
    public function init(): void
    {
        $this->sourcePath = __DIR__;

        parent::init();
    }

    /**
     * Returns the URL of the checkout module.
     */
    public static function moduleUrl(): string
    {
        return Craft::$app->getAssetManager()->getPublishedUrl(__DIR__, true, 'checkout.js');
    }
}
