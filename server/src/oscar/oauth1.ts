import { createHmac, randomBytes } from 'node:crypto';

export type OAuthParameters = Record<string, string>;

export function oauthPercentEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function createOAuthAuthorization(input: {
  method: string;
  url: URL;
  consumerKey: string;
  consumerSecret: string;
  token?: string;
  tokenSecret?: string;
  callback?: string;
  verifier?: string;
  bodyParameters?: OAuthParameters;
  nonce?: string;
  timestamp?: string;
}): string {
  const oauth: OAuthParameters = {
    oauth_consumer_key: input.consumerKey,
    oauth_nonce: input.nonce ?? randomBytes(18).toString('base64url'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: input.timestamp ?? Math.floor(Date.now() / 1000).toString(),
  };
  if (input.token) oauth.oauth_token = input.token;
  if (input.callback) oauth.oauth_callback = input.callback;
  if (input.verifier) oauth.oauth_verifier = input.verifier;

  const parameters: Array<[string, string]> = [];
  for (const [key, value] of input.url.searchParams) parameters.push([key, value]);
  for (const [key, value] of Object.entries(input.bodyParameters ?? {})) parameters.push([key, value]);
  for (const [key, value] of Object.entries(oauth)) parameters.push([key, value]);

  const normalized = parameters
    .map(([key, value]) => [oauthPercentEncode(key), oauthPercentEncode(value)] as const)
    // RFC 5849 orders the percent-encoded octets. localeCompare is unsuitable
    // here because punctuation ordering varies by locale/collation.
    .sort(([aKey, aValue], [bKey, bValue]) =>
      aKey < bKey ? -1 : aKey > bKey ? 1 : aValue < bValue ? -1 : aValue > bValue ? 1 : 0,
    )
    .map(([key, value]) => `${key}=${value}`)
    .join('&');

  const baseUri = new URL(input.url.toString());
  baseUri.search = '';
  baseUri.hash = '';
  if ((baseUri.protocol === 'https:' && baseUri.port === '443') || (baseUri.protocol === 'http:' && baseUri.port === '80')) {
    baseUri.port = '';
  }

  const signatureBase = [
    input.method.toUpperCase(),
    oauthPercentEncode(baseUri.toString()),
    oauthPercentEncode(normalized),
  ].join('&');
  const signingKey = `${oauthPercentEncode(input.consumerSecret)}&${oauthPercentEncode(input.tokenSecret ?? '')}`;
  oauth.oauth_signature = createHmac('sha1', signingKey).update(signatureBase).digest('base64');

  return `OAuth ${Object.entries(oauth)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${oauthPercentEncode(key)}="${oauthPercentEncode(value)}"`)
    .join(', ')}`;
}

export function parseOAuthForm(body: string): URLSearchParams {
  const parsed = new URLSearchParams(body);
  if (!parsed.get('oauth_token') || !parsed.get('oauth_token_secret')) {
    throw new OscarProtocolError('OSCAR returned an incomplete OAuth credential response', 'malformed_response');
  }
  return parsed;
}

export class OscarProtocolError extends Error {
  readonly status: number;
  constructor(
    message: string,
    readonly category: string,
    status = 502,
  ) {
    super(message);
    this.status = status;
  }
}
