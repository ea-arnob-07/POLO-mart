class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InputError(`${label} must be an object.`);
  return value;
}

function string(value, label, max = 160, required = true) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new InputError(`Enter ${label} (up to ${max} characters).`);
  }
  return value.trim();
}

function integer(value, label, min = 0, max = 1000000) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number) || number < min || number > max) {
    throw new InputError(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return number;
}

function flag(value, label) {
  if (![true, false, 0, 1].includes(value)) throw new InputError(`${label} must be on or off.`);
  return Boolean(value);
}

function slug(value, label, pattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/) {
  const result = string(value, label, 90);
  if (!pattern.test(result) || result === 'all') throw new InputError(`Use a valid ${label}.`);
  return result;
}

function webLink(value, label, allowAnchor = false) {
  const input = string(value, label, 600, false);
  if (!input || (allowAnchor && /^#[a-z][a-z0-9-]*$/.test(input))) return input;
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new InputError(`Enter a valid HTTPS URL for ${label}.`);
  }
  if (url.protocol !== 'https:' || url.username || url.password) throw new InputError(`Use an HTTPS URL for ${label}.`);
  return url.href;
}

function imageUrl(value, label, required = false) {
  const input = string(value, label, 600, required);
  if (/^\/(?:assets|uploads)\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:webp|jpe?g|png)$/i.test(input)) return input;
  return webLink(input, label);
}

function phone(value, label, whatsapp = false) {
  const input = string(value, label, 30).replace(/[+()\s-]/g, '');
  if (whatsapp && /^01[3-9]\d{8}$/.test(input)) return '88' + input;
  if (!(whatsapp ? /^[1-9]\d{7,14}$/ : /^\d{8,15}$/).test(input)) throw new InputError(`Enter a valid ${label}.`);
  return input;
}

module.exports = { InputError, record, string, integer, flag, slug, webLink, imageUrl, phone };
