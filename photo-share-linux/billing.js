require('dotenv').config();
const Stripe = require('stripe');
const db = require('./db');

const STRIPE_SECRET = process.env.STRIPE_SECRET_KEY || '';
const PRICE_ID = process.env.STRIPE_PRICE_ID || '';
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const APP_URL = process.env.APP_URL || 'https://share.media-dump.com';

// A value is "real" only if present and not the .env.example placeholder.
function isReal(v) {
  return !!v && !v.includes('xxx');
}

const stripe = isReal(STRIPE_SECRET) ? new Stripe(STRIPE_SECRET) : null;

// Billing is only "on" once all three secrets are present AND not placeholders.
function isConfigured() {
  return !!(stripe && isReal(PRICE_ID) && isReal(WEBHOOK_SECRET));
}

// Create a Stripe Checkout session for the Pro subscription; returns the redirect URL.
async function createCheckoutSession(user) {
  if (!stripe || !PRICE_ID) {
    throw Object.assign(new Error('billing not configured'), { status: 503, code: 'BILLING_OFF' });
  }
  let customerId = user.stripe_customer_id;
  if (!customerId) {
    const customer = await stripe.customers.create({ email: user.email, metadata: { userId: user.id } });
    customerId = customer.id;
    db.prepare('UPDATE users SET stripe_customer_id = ? WHERE id = ?').run(customerId, user.id);
  }
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: customerId,
    line_items: [{ price: PRICE_ID, quantity: 1 }],
    client_reference_id: user.id,
    success_url: `${APP_URL}/account.html?upgraded=1`,
    cancel_url: `${APP_URL}/account.html`,
  });
  return session.url;
}

// Verify a webhook payload's signature and return the parsed event.
function constructEvent(rawBody, signature) {
  return stripe.webhooks.constructEvent(rawBody, signature, WEBHOOK_SECRET);
}

function setPlanByCustomer(customerId, plan) {
  db.prepare('UPDATE users SET plan = ? WHERE stripe_customer_id = ?').run(plan, customerId);
}

// React to the subscription lifecycle events we care about.
function handleEvent(event) {
  switch (event.type) {
    case 'checkout.session.completed': {
      const s = event.data.object;
      if (s.client_reference_id) {
        db.prepare(
          'UPDATE users SET plan = ?, stripe_customer_id = COALESCE(stripe_customer_id, ?) WHERE id = ?'
        ).run('pro', s.customer, s.client_reference_id);
      }
      break;
    }
    case 'customer.subscription.updated': {
      const sub = event.data.object;
      const active = sub.status === 'active' || sub.status === 'trialing';
      setPlanByCustomer(sub.customer, active ? 'pro' : 'free');
      break;
    }
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused': {
      setPlanByCustomer(event.data.object.customer, 'free');
      break;
    }
    default:
      break; // ignore everything else
  }
}

module.exports = { stripe, isConfigured, createCheckoutSession, constructEvent, handleEvent, APP_URL };
