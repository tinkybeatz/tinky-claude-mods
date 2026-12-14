# Documenting rules

How documentation in {{projectName}} is written and kept true: READMEs, guides, API
descriptions, decision records, conventions files, PR bodies and ticket texts. The
project stated no documenting rules of its own, so godmode wrote these and follows them.
Edit this file to change them: every agent reads it.

## Where the documentation lives

- In the repo: {{docsPlaces}}
- A document sits next to what it describes: a package's README in the package, a guide
  in the docs folder, a decision in the decision records.

## What gets documented

- What a reader cannot see from the code: what the thing is for, how to run it, what an
  option does, why a choice was made.
- A new command, setting, endpoint, environment variable or public function gets a line
  where its neighbours are documented.
- A decision that would surprise the next person (a trade-off, a thing not done on
  purpose) gets a decision record, or a line in the decisions log.
- What the code already says clearly is not repeated in prose.

## Keeping documentation true

- A change that makes a document wrong updates the document in the same PR.
- After godmode's review of a PR, the reviewer lists each document the change made out of
  date and why; the update lands in that PR before it merges.
- Update what the change touched, and leave the rest of the page as it is.
- A document nobody can keep up to date is deleted, not left to rot.
- Dates are absolute (`2026-10-16`), never "last week".

## Writing

- Plain, everyday English, in full sentences. Short sentences; one idea each.
- Say the point first, then the detail.
- Define a term the first time it appears, with an example.
- Concrete over abstract: a command, a path, a number, an example output.
- Present tense and active voice: "The worker retries three times", not "Retries will be
  attempted".

## Shape

- Headings a reader can scan. Lists for steps and options; prose for reasons.
- Code, commands and paths in backticks. A command block shows a command that runs as
  written.
- Link to the code (`path:line`) instead of copying long snippets that will go stale.
- A new page follows the shape of the pages around it.
