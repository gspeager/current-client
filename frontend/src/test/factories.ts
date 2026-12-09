import { BranchInfo, TrackerLinks } from '@current-client-bindings/app'

// The repository most tests open.
export const REPO = '/repos/app'

export const branchInfo = (fields: Partial<BranchInfo> & { name: string }) => new BranchInfo(fields)

// What TrackerService.Links sends for an OpenProject site.
export const openProject = new TrackerLinks({
  site: 'https://op.example.com/',
  kind: 'openproject',
  browse: 'https://op.example.com/work_packages/',
  keyPrefix: 'OP#',
  keyPattern: '(?:^|[^\\w/.-])(OP#[1-9]\\d*)\\b',
  branchKeyPattern: '(?:^|/)(OP#[1-9]\\d*)(?:[-_/]|$)',
  hostName: 'op.example.com',
  reading: true,
})
