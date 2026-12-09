/**
 * The Payment Intents gateway’s module for Commerce’s hosted checkout (see `CheckoutGatewayInterface`).
 *
 * `mount()` renders the Payment Element. When the checkout’s Pay button calls `submit()`, the checkout creates the
 * PaymentIntent, this module confirms it with Stripe, and the checkout completes the payment.
 *
 * `mountAddress()` renders the Address Element in place of the checkout’s address fields, when the gateway is set to
 * collect addresses.
 *
 * `mountExpress()` renders the Express Checkout Element (Apple Pay, Google Pay, Link) above the checkout. The wallet’s
 * sheet collects the email and addresses, which are set on the cart before paying.
 */

let stripePromise;
// Replaced with the translated message when the module mounts
let LOAD_ERROR = 'Stripe couldn’t be loaded.';

function loadStripe(publishableKey) {
  stripePromise ??= new Promise((resolve, reject) => {
    if (window.Stripe) return resolve(window.Stripe);
    const script = Object.assign(document.createElement('script'), {
      src: 'https://js.stripe.com/v3/',
      async: true,
    });
    script.onload = () => resolve(window.Stripe);
    script.onerror = () => reject(new Error(LOAD_ERROR));
    document.head.appendChild(script);
  });
  return stripePromise.then((Stripe) => Stripe(publishableKey));
}

const minor = (amount, config) =>
  Math.round(Number(amount) * 10 ** config.subunits);

function elementsOptions(context, amount) {
  const {config, theme} = context;
  return {
    mode: 'payment',
    amount: minor(amount, config),
    currency: config.currency,
    captureMethod: config.captureMethod,
    locale: config.locale?.slice(0, 2),
    appearance: {
      theme: theme.dark ? 'night' : 'stripe',
      variables: {
        colorPrimary: theme.brandColor,
        borderRadius: theme.radius,
        fontFamily: theme.fontFamily,
      },
    },
  };
}

function billingDetails(cart) {
  const a = cart.billingAddress;
  if (!a?.countryCode) return {email: cart.email || undefined};
  return {
    name:
      a.fullName ||
      [a.firstName, a.lastName].filter(Boolean).join(' ') ||
      undefined,
    email: cart.email || undefined,
    address: {
      line1: a.addressLine1 || '',
      line2: a.addressLine2 || '',
      city: a.locality || '',
      state: a.administrativeArea || '',
      postal_code: a.postalCode || '',
      country: a.countryCode,
    },
  };
}

/**
 * Creates the PaymentIntent, confirms it with Stripe, and completes the payment. Resolves to the checkout’s payment
 * payload. Payment methods that need a redirect (such as a bank’s page) leave the page, and come back to Commerce’s
 * `complete-payment` action.
 */
async function pay(stripe, elements, context, confirmParams = {}) {
  const result = await context.startPayment();
  if (result.status !== 'ACTION') return result;

  const action = JSON.parse(result.action);
  const {error} = await stripe.confirmPayment({
    elements,
    clientSecret: action.clientSecret,
    confirmParams: {return_url: action.returnUrl, ...confirmParams},
    redirect: 'if_required',
  });

  if (error) return {status: 'FAILED', message: error.message};

  return context.completePayment(result.transactionHash);
}

function nameParts(name = '') {
  const [firstName, ...rest] = name.trim().split(/\s+/);
  return {firstName: firstName || '', lastName: rest.join(' ')};
}

function toAddress(name, address) {
  return {
    ...nameParts(name),
    addressLine1: address.line1 || '',
    addressLine2: address.line2 || '',
    locality: address.city || '',
    administrativeArea: address.state || '',
    postalCode: address.postal_code || '',
    countryCode: address.country || '',
  };
}

const shippingRates = (cart) =>
  cart.shippingMethods.map((m) => ({
    id: m.handle,
    displayName: m.name,
    amount: 0,
    _price: m.price.amount,
  }));

export default {
  async mount(element, context) {
    const {ui, config, cart, amount} = context;
    LOAD_ERROR = config.messages.loadError;
    const skeleton = ui.skeleton();
    const slot = document.createElement('div');
    element.append(skeleton, slot);

    const stripe = await loadStripe(config.publishableKey);
    const elements = stripe.elements(elementsOptions(context, amount.amount));

    // We pass the billing details we already have when confirming, and Stripe collects whatever we don’t, such as a
    // phone number for Link. Saying `never` for all billing details would make Stripe require every field, phone included.
    const known = billingDetails(cart);
    const paymentElement = elements.create('payment', {
      layout: 'tabs',
      fields: {
        billingDetails: {
          email: 'never',
          ...(known.name ? {name: 'never'} : {}),
          ...(known.address ? {address: 'never'} : {}),
        },
      },
      defaultValues: {
        billingDetails: {
          email: cart.email || undefined,
          name: billingDetails(cart).name,
        },
      },
    });
    await new Promise((resolve) => {
      paymentElement.on('ready', resolve);
      paymentElement.on('loaderror', (e) => {
        slot.replaceWith(
          ui.alert(e.error?.message || config.messages.loadError)
        );
        resolve();
      });
      paymentElement.mount(slot);
    });
    skeleton.remove();

    return {
      async submit() {
        const {error} = await elements.submit();
        if (error) return {status: 'FAILED', message: error.message};

        return pay(stripe, elements, context, {
          payment_method_data: {billing_details: billingDetails(context.cart)},
        });
      },
      destroy() {
        paymentElement.destroy();
        element.replaceChildren();
      },
    };
  },

  /**
   * Renders Stripe’s Address Element in place of the checkout’s address fields, for the addresses chosen in the
   * gateway’s “Hosted Checkout Addresses” setting. Each complete address is handed back to the checkout, which saves it
   * to the cart.
   */
  async mountAddress(element, context) {
    const {config, type, address, countries, onChange, ui} = context;
    LOAD_ERROR = config.messages.loadError;
    const skeleton = ui.skeleton();
    const slot = document.createElement('div');
    element.append(skeleton, slot);

    const stripe = await loadStripe(config.publishableKey);
    const elements = stripe.elements({
      locale: config.locale?.slice(0, 2),
      appearance: elementsOptions(context, 0).appearance,
    });
    const name = address
      ? [address.firstName, address.lastName].filter(Boolean).join(' ')
      : '';
    const addressElement = elements.create('address', {
      mode: type,
      allowedCountries: countries,
      defaultValues: address?.countryCode
        ? {
            name,
            address: {
              line1: address.addressLine1 || '',
              line2: address.addressLine2 || '',
              city: address.locality || '',
              state: address.administrativeArea || '',
              postal_code: address.postalCode || '',
              country: address.countryCode,
            },
          }
        : undefined,
    });

    let last = null;
    addressElement.on('change', (event) => {
      if (!event.complete) return;
      const next = toAddress(event.value.name, event.value.address);
      const key = JSON.stringify(next);
      if (key === last) return;
      last = key;
      onChange(next);
    });
    await new Promise((resolve) => {
      addressElement.on('ready', resolve);
      addressElement.on('loaderror', (e) => {
        slot.replaceWith(
          ui.alert(e.error?.message || config.messages.loadError)
        );
        resolve();
      });
      addressElement.mount(slot);
    });
    skeleton.remove();

    return {
      destroy() {
        addressElement.destroy();
        element.replaceChildren();
      },
    };
  },

  async mountExpress(element, context) {
    const {config, cartApi, t} = context;
    LOAD_ERROR = config.messages.loadError;
    let cart = context.cart;
    const stripe = await loadStripe(config.publishableKey);
    const elements = stripe.elements(
      elementsOptions(context, cart.outstandingBalance.amount)
    );
    const express = elements.create('expressCheckout', {
      buttonHeight: 48,
    });

    const sync = (next) => {
      cart = next;
      elements.update({amount: minor(cart.outstandingBalance.amount, config)});
    };
    const rates = () =>
      shippingRates(cart).map(({_price, ...r}) => ({
        ...r,
        amount: minor(_price, config),
      }));

    express.on('click', (event) => {
      const options = {emailRequired: true, billingAddressRequired: true};
      if (cart.requiresShipping) {
        options.shippingAddressRequired = true;
        // Rates depend on the address, so the sheet starts with what the cart has and updates once it’s shared
        options.shippingRates = rates().length
          ? rates()
          : [{id: 'pending', displayName: t('Shipping'), amount: 0}];
      }
      event.resolve(options);
    });

    express.on('shippingaddresschange', async (event) => {
      const a = event.address;
      const {cart: next} = await cartApi.setAddresses({
        estimatedShippingAddress: {
          countryCode: a.country,
          administrativeArea: a.state || '',
          locality: a.city || '',
          postalCode: a.postal_code || '',
        },
      });
      sync(next);
      if (!rates().length) return event.reject();
      if (!cart.shippingMethodHandle) {
        sync((await cartApi.setShippingMethod(rates()[0].id)).cart);
      }
      event.resolve({shippingRates: rates()});
    });

    express.on('shippingratechange', async (event) => {
      const {cart: next, errors} = await cartApi.setShippingMethod(
        event.shippingRate.id
      );
      sync(next);
      errors.length ? event.reject() : event.resolve();
    });

    express.on('confirm', async (event) => {
      const fail = (message) => {
        event.paymentFailed({reason: 'fail'});
        context.onResult?.({status: 'FAILED', message});
      };

      let result = await cartApi.setEmail(event.billingDetails.email);
      if (result.errors.length) return fail(result.errors[0]);

      const billing = toAddress(
        event.billingDetails.name,
        event.billingDetails.address
      );
      result = await cartApi.setAddresses(
        event.shippingAddress
          ? {
              shippingAddress: toAddress(
                event.shippingAddress.name,
                event.shippingAddress.address
              ),
              billingAddress: billing,
            }
          : {billingAddress: billing}
      );
      if (result.errors.length) return fail(result.errors[0]);
      sync(result.cart);

      const payment = await pay(stripe, elements, context);
      if (payment.status === 'FAILED') return fail(payment.message);
      context.onResult?.(payment);
    });

    // Hide the slot when the customer’s device has no wallet to offer
    express.on('ready', ({availablePaymentMethods}) => {
      if (!availablePaymentMethods) element.hidden = true;
    });
    express.mount(element);

    return {destroy: () => express.destroy()};
  },
};
