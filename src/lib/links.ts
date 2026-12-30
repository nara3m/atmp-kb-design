// Study IDs and addresses become outside links. Check these address patterns when the portals change.
export function studyLink(id: string): string | null {
  const value = id.trim();
  if (/^NCT\d{8}$/i.test(value)) {
    return `https://clinicaltrials.gov/study/${value.toUpperCase()}`;
  }
  if (/^\d{4}-\d{6}-\d{2}-\d{2}$/.test(value)) {
    return `https://euclinicaltrials.eu/search-for-clinical-trials/?lang=en&EUCT=${value}`;
  }
  if (/^\d{4}-\d{6}-\d{2}$/.test(value)) {
    return `https://www.clinicaltrialsregister.eu/ctr-search/search?query=${value}`;
  }
  return null;
}

// Makes a full web address from what a person typed. A bare DOI becomes a doi.org address.
// Returns null when the text is not an address.
export function toUrl(text: string): string | null {
  const value = text.trim().replace(/^doi:\s*/i, "");
  if (!value || /\s/.test(value)) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (/^10\.\d{4,}(\.\d+)*\/\S+$/.test(value) || /^10\.\d+\/\S+$/.test(value)) return `https://doi.org/${value}`;
  if (/^([a-z0-9-]+\.)+[a-z]{2,}([/?#:]\S*)?$/i.test(value)) return `https://${value}`;
  return null;
}

// What readers see: only the domain, such as github.com. The link itself keeps the full address.
export function shortUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
