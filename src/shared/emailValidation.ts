const RESERVED_AND_DUMMY_TLDS = new Set([
  'test',
  'example',
  'invalid',
  'localhost',
  'local',
  'localdomain',
  'lan',
  'home',
  'internal',
  'arpa',
  'onion',
  'dummy',
  'fake',
  'none',
  'null',
]);

const DOMAIN_TYPO_SUGGESTIONS: Record<string, string> = {
  'gamil.com': 'gmail.com',
  'gmial.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmaill.com': 'gmail.com',
  'gmail.con': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.cm': 'gmail.com',
  'gmail.om': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'yhoo.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com',
  'outlok.com': 'outlook.com',
  'outllok.com': 'outlook.com',
  'outlook.con': 'outlook.com',
  'hotmal.com': 'hotmail.com',
  'hotmial.com': 'hotmail.com',
  'hotmail.con': 'hotmail.com',
  'icloud.con': 'icloud.com',
  'protonmail.con': 'protonmail.com',
};

const BLOCKED_DUMMY_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'example.edu',
  'test.com',
  'test.org',
  'test.net',
  'test.io',
  'testing.com',
  'dummy.com',
  'dummy.org',
  'dummy.net',
  'fake.com',
  'fake.org',
  'fakedomain.com',
  'sample.com',
  'demo.com',
  'placeholder.com',
  'domain.com',
  'email.com',
  'foo.com',
  'bar.com',
  'foobar.com',
  'baz.com',
  'asdf.com',
  'qwerty.com',
  'noemail.com',
  'nomail.com',
  'none.com',
  'null.com',
  'na.com',
  'noreply.com',
  'no-reply.com',
  'donotreply.com',
  'localhost.com',
]);

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com',
  'mailinator.net',
  'mailinator.org',
  'mailinator2.com',
  'notmailinator.com',
  'guerrillamail.com',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamail.biz',
  'guerrillamail.de',
  'guerrillamailblock.com',
  'sharklasers.com',
  'grr.la',
  'pokemail.net',
  'spam4.me',
  'tempmail.com',
  'temp-mail.org',
  'temp-mail.io',
  'temp-mail.ru',
  'tempmailo.com',
  'tempmail.eu',
  'tempmail2.com',
  'tempmaildemo.com',
  'tempmailer.com',
  'tempmailer.de',
  'tmpmail.org',
  'tmpmail.net',
  'tempemail.com',
  'tempemail.net',
  'tempemail.biz',
  'tempinbox.com',
  'tempinbox.co.uk',
  'temporaryemail.net',
  'temporaryinbox.com',
  'temporaryforwarding.com',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
  '10minutemail.com',
  '10minutemail.net',
  '10minemail.com',
  'minutemail.com',
  'throwawaymail.com',
  'throwam.com',
  'throam.com',
  'trashmail.com',
  'trashmail.me',
  'trashmail.net',
  'trash-mail.com',
  'trash-mail.de',
  'trashemail.de',
  'trashmailer.com',
  'trashymail.com',
  'trashymail.net',
  'getnada.com',
  'nada.email',
  'dispostable.com',
  'fakeinbox.com',
  'maildrop.me',
  'mintemail.com',
  'mytemp.email',
  'mohmal.com',
  'tempail.com',
  'burnermail.io',
  'mailnesia.com',
  'dropmail.me',
  'harakirimail.com',
  'mailcatch.com',
  'spamgourmet.com',
  'mailnull.com',
  'incognitomail.org',
  'jetable.org',
  'anonbox.net',
  'meltmail.com',
  'emailondeck.com',
  'crazymailing.com',
  'inboxkitten.com',
  'tmail.ws',
  'moakt.com',
  'tempr.email',
  'discard.email',
  'spambox.us',
  'wegwerfmail.de',
  'wegwerfadresse.de',
  'devnullmail.com',
  'dodgeit.com',
  'dodgit.com',
  'e4ward.com',
  'filzmail.com',
  'gishpuppy.com',
  'hidemail.de',
  'kasmail.com',
  'mailexpire.com',
  'mailmetrash.com',
  'mailmoat.com',
  'mailscrap.com',
  'mailshell.com',
  'mailsiphon.com',
  'mailslite.com',
  'mailzilla.com',
  'neverbox.com',
  'nowmymail.com',
  'oneoffemail.com',
  'onewaymail.com',
  'pookmail.com',
  'quickinbox.com',
  'selfdestructingmail.com',
  'sendspamhere.com',
  'shiftmail.com',
  'shitmail.me',
  'shortmail.net',
  'slopsbox.com',
  'sneakemail.com',
  'spam.la',
  'spamavert.com',
  'spambog.com',
  'spambog.de',
  'spambog.ru',
  'spamex.com',
  'spamfree24.com',
  'spamfree24.de',
  'spamfree24.org',
  'spamherelots.com',
  'spamhole.com',
  'spammotel.com',
  'spamobox.com',
  'teleworm.com',
  'teleworm.us',
  'thisisnotmyrealemail.com',
  'tmailinator.com',
  'veryrealemail.com',
  'whyspam.me',
  'willselfdestruct.com',
  'zehnminutenmail.de',
]);

const DUMMY_LOCAL_PARTS = new Set([
  'test',
  'testing',
  'test123',
  'testuser',
  'dummy',
  'fake',
  'sample',
  'demo',
  'asdf',
  'asdfasdf',
  'qwerty',
  'foobar',
  'noreply',
  'no-reply',
  'donotreply',
  'do-not-reply',
  'mailer-daemon',
  'postmaster',
  '1234',
  '12345',
  '123456',
  'aaa',
  'aaaa',
]);

function matchesDomainOrSubdomain(domain: string, set: Set<string>): boolean {
  if (set.has(domain)) return true;
  const parts = domain.split('.');
  for (let i = 1; i < parts.length - 1; i++) {
    const suffix = parts.slice(i).join('.');
    if (set.has(suffix)) return true;
  }
  return false;
}

export interface EmailValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

export function validateContactEmail(raw: string): EmailValidationResult {
  const normalized = String(raw ?? '').trim().toLowerCase();

  if (!normalized) {
    return { valid: false, normalized, error: 'Email is required.' };
  }

  if (normalized.length > 254) {
    return { valid: false, normalized, error: 'Email must be 254 characters or fewer.' };
  }

  const atIndex = normalized.indexOf('@');
  if (atIndex <= 0 || atIndex !== normalized.lastIndexOf('@')) {
    return { valid: false, normalized, error: 'Please enter a valid email address.' };
  }

  const local = normalized.slice(0, atIndex);
  const domain = normalized.slice(atIndex + 1);

  if (
    local.length > 64 ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..') ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)
  ) {
    return { valid: false, normalized, error: 'Please enter a valid email address.' };
  }

  if (
    domain.length < 4 ||
    domain.length > 253 ||
    !domain.includes('.') ||
    domain.startsWith('.') ||
    domain.endsWith('.')
  ) {
    return { valid: false, normalized, error: 'Please enter a valid email domain.' };
  }

  const labels = domain.split('.');
  if (labels.some((lbl) => !lbl || lbl.length > 63 || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(lbl))) {
    return { valid: false, normalized, error: 'Please enter a valid email domain.' };
  }

  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,24}$/.test(tld)) {
    return { valid: false, normalized, error: 'Please enter an email address with a valid domain.' };
  }

  if (RESERVED_AND_DUMMY_TLDS.has(tld)) {
    return { valid: false, normalized, error: 'Please enter a real email address (dummy or local domains are not allowed).' };
  }

  const typoSuggestion = DOMAIN_TYPO_SUGGESTIONS[domain];
  if (typoSuggestion) {
    return { valid: false, normalized, error: `Did you mean ${typoSuggestion}? Please check your email domain.` };
  }

  if (matchesDomainOrSubdomain(domain, BLOCKED_DUMMY_DOMAINS)) {
    return { valid: false, normalized, error: 'Please use your real email address instead of a dummy or example domain.' };
  }

  if (matchesDomainOrSubdomain(domain, DISPOSABLE_EMAIL_DOMAINS)) {
    return { valid: false, normalized, error: 'Temporary or disposable email addresses are not allowed.' };
  }

  if (DUMMY_LOCAL_PARTS.has(local)) {
    return { valid: false, normalized, error: 'Please enter your real email address so I can reply to you.' };
  }

  return { valid: true, normalized };
}
