import { useMemo } from "react";
import { marked } from "marked";
import readme from "../../../README.md?raw";

export function ReadmeTab() {
  const html = useMemo(() => marked.parse(readme, { async: false }) as string, []);
  return (
    <article
      className="readme"
      // The README is bundled from this repository, never user input.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
