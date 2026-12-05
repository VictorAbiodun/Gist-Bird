const SCHOOL_SUFFIXES = [
  '.edu.ng',
  '.edu',
  '.edu.gh',
  '.edu.ke',
  '.edu.za',
  '.edu.au',
  '.edu.sg',
  '.ac.uk',
  '.ac.za',
  '.ac.ke',
  '.ac.ng',
];

export function isSchoolEmailDomain(email: string, extraAllowedDomains: string[] = []): boolean {
  const normalized = email.trim().toLowerCase();
  const parts = normalized.split('@');
  if (parts.length !== 2) return false;
  const domain = parts[1];
  if (!domain || !domain.includes('.')) return false;

  if (
    extraAllowedDomains.some(
      (d) => d && (domain === d.toLowerCase() || domain.endsWith('.' + d.toLowerCase()))
    )
  ) {
    return true;
  }

  return SCHOOL_SUFFIXES.some((suffix) => domain.endsWith(suffix));
}
