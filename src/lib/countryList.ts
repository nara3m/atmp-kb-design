import numeric from "./iso-numeric.json" with { type: "json" };
import { countryName } from "./countries.ts";

export interface CountryOption {
  code: string;
  name: string;
}

// Every country code the editor accepts, sorted by name.
export const COUNTRIES: CountryOption[] = [...new Set(Object.values(numeric as Record<string, string>)), "XK"]
  .map((code) => ({ code, name: countryName(code) }))
  .sort((a, b) => a.name.localeCompare(b.name));
