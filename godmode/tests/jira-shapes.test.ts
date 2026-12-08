import { expect, test } from 'claude-code/testing'

import { pickServer } from '../hooks/jira'
import type { JiraServer } from '../hooks/jira'

const server = (name: string, tools: string[]): JiraServer => ({ name, tools: new Set(tools) })
const RETIRING = server('claude_ai_Atlassian_Rovo', ['getJiraIssue', 'searchJiraIssuesUsingJql', 'createJiraIssue', 'transitionJiraIssue', 'getTransitionsForJiraIssue'])
const RETIRING_TOO = server('claude_ai_Atlassian_Rovo_2', ['getJiraIssue', 'searchJiraIssuesUsingJql', 'createJiraIssue', 'transitionJiraIssue'])
const CURRENT = server('claude_ai_Atlassian_MCP', ['getJiraIssue', 'searchJiraIssuesUsingJql', 'createJiraIssue', 'transitionJiraIssue', 'discover', 'executeRead'])

test('with the current Atlassian connector and retiring ones attached, godmode uses the current one unless the setup named another', () => {
  expect(pickServer([RETIRING, CURRENT, RETIRING_TOO], undefined)).toBe(CURRENT)
  expect(pickServer([RETIRING, CURRENT, RETIRING_TOO], 'claude.ai Atlassian Rovo')).toBe(RETIRING)
  // Two retiring ones and no current one: nothing to prefer, so the person picks.
  expect(String(pickServer([RETIRING, RETIRING_TOO], undefined))).toContain('Several Atlassian servers are connected')
})
