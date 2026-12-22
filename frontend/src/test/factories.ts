import { BranchInfo, TrackerLinks, type FileStatus } from '@current-client-bindings/app'
import { isStagedStatus, isUnstagedStatus } from '../features/working-copy/fileStatus'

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

export function fileStatus(path: string, overrides: Partial<FileStatus> = {}): FileStatus {
  return {
    path,
    origPath: '',
    indexStatus: '.',
    worktreeStatus: 'M',
    conflicted: false,
    indexAdded: 0,
    indexRemoved: 0,
    indexBinary: false,
    workAdded: 1,
    workRemoved: 1,
    workBinary: false,
    submodule: null,
    lfs: false,
    ...overrides,
  }
}

export function workingTreeFor(files: FileStatus[]) {
  return {
    files,
    conflicted: files.filter((f) => f.conflicted),
    staged: files.filter((f) => !f.conflicted && isStagedStatus(f.indexStatus)),
    unstaged: files.filter((f) => !f.conflicted && isUnstagedStatus(f.worktreeStatus)),
    error: null,
    loadStatus: vi.fn(),
  }
}
