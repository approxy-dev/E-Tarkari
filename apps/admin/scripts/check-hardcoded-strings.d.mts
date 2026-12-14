export interface HardcodedStringViolation {
  file: string;
  line: number;
  kind: string;
  text: string;
}

export const ALLOWLIST: Array<{ file: string; text: string; reason: string }>;

export function findHardcodedStrings(source: string, filename: string): HardcodedStringViolation[];
