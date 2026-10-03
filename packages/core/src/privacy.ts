const SENSITIVE_SUFFIXES = [
  "chase.com",
  "wellsfargo.com",
  "bankofamerica.com",
  "capitalone.com",
  "citi.com",
  "americanexpress.com",
  "schwab.com",
  "fidelity.com",
  "vanguard.com",
  "paypal.com",
  "venmo.com",
  "mail.google.com",
  "gmail.com",
  "outlook.live.com",
  "outlook.office.com",
  "outlook.office365.com",
  "mail.yahoo.com",
  "icloud.com",
  "mychart.com",
  "epic.com",
  "healthcare.gov",
  "patientgateway.org",
];

const SENSITIVE_LABELS = ["bank", "banking", "mychart", "healthcare", "patient"];

const NO_AUTOMATION_SUFFIXES = ["linkedin.com", "twitter.com", "x.com"];

function hostMatches(hostname: string, suffix: string): boolean {
  return hostname === suffix || hostname.endsWith(`.${suffix}`);
}

export function isSensitiveUrl(input: string): boolean {
  let hostname = "";
  try {
    hostname = new URL(input).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (SENSITIVE_SUFFIXES.some((suffix) => hostMatches(hostname, suffix))) return true;
  const labels = hostname.split(".");
  return labels.some((label) => SENSITIVE_LABELS.includes(label));
}

export function isAutomationBlocked(input: string): boolean {
  let hostname = "";
  try {
    hostname = new URL(input).hostname.toLowerCase();
  } catch {
    return false;
  }
  return NO_AUTOMATION_SUFFIXES.some((suffix) => hostMatches(hostname, suffix));
}

export function captureAllowed(input: {
  url: string;
  captureEnabled: boolean;
  privateWindow: boolean;
}): { ok: boolean; reason?: string } {
  if (!input.captureEnabled) return { ok: false, reason: "Capture is off for this community." };
  if (input.privateWindow) return { ok: false, reason: "Private windows are ignored." };
  if (isSensitiveUrl(input.url)) return { ok: false, reason: "This site is on the sensitive list." };
  return { ok: true };
}
