import { createHmac, timingSafeEqual } from 'crypto';

/** How far `webhook-timestamp` may be from now, either way, as the Standard Webhooks libraries hold it. */
export const STANDARD_TOLERANCE_MS = 5 * 60 * 1000;

const SECRET_PREFIX = 'whsec_';
const SIGNATURE_V1 = 'v1,';
// The form the Standard Webhooks libraries decode a secret from: standard base64 with its padding.
// Any other secret, an older Costnative one in URL-safe text or one a customer chose, is keyed by
// its own bytes, as Costnative signs it.
const PADDED_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const WHOLE_SECONDS = /^-?\d+$/;

/** The key `webhook-signature` is signed with for secret. */
export function standardSigningKey(secret: string): Buffer {
	const encoded = secret.startsWith(SECRET_PREFIX) ? secret.slice(SECRET_PREFIX.length) : '';
	return encoded !== '' && PADDED_BASE64.test(encoded)
		? Buffer.from(encoded, 'base64')
		: Buffer.from(secret, 'utf8');
}

/**
 * Whether a delivery is Costnative's, signed with secret the Standard Webhooks way: webhook-id and
 * webhook-timestamp present, the timestamp within STANDARD_TOLERANCE_MS of nowMs, and one `v1`
 * entry of webhook-signature the HMAC-SHA256 of `{id}.{timestamp}.{body}`, so a delivery signed
 * during a secret rotation verifies with either secret. A delivery without a signature is never
 * valid.
 */
export function isValidDelivery(
	rawBody: Buffer,
	header: (name: string) => string | undefined,
	secret: string,
	nowMs: number,
): boolean {
	const signatures = header('webhook-signature');
	const id = header('webhook-id');
	const timestamp = header('webhook-timestamp');
	if (!signatures || !id || !timestamp || !WHOLE_SECONDS.test(timestamp)) {
		return false;
	}
	if (Math.abs(nowMs - Number(timestamp) * 1000) > STANDARD_TOLERANCE_MS) {
		return false;
	}
	const expected = createHmac('sha256', standardSigningKey(secret))
		.update(`${id}.${timestamp}.`)
		.update(rawBody)
		.digest();
	return signatures.split(/\s+/).some((entry) => {
		const encoded = entry.startsWith(SIGNATURE_V1) ? entry.slice(SIGNATURE_V1.length) : '';
		if (!PADDED_BASE64.test(encoded) || encoded === '') {
			return false;
		}
		const actual = Buffer.from(encoded, 'base64');
		return actual.length === expected.length && timingSafeEqual(actual, expected);
	});
}
