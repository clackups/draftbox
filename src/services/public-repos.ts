// Policy for public repositories (config `publicRepos`):
//
//   'admin-approved'  only accounts an administrator has approved (and the
//                     administrator accounts) may make repositories public
//   'allowed'         every account may
//   'disabled'        nobody may
//
// enforcePublicRepoPolicy runs on start and makes the public
// repositories private whose owners the policy does not allow them.

import type { Config } from '../config.ts';
import type { MetaStore, Tx } from '../db/store.ts';
import { indexVisibility, type Repo, type User } from '../db/models.ts';

export const PUBLIC_REPO_POLICIES = ['admin-approved', 'allowed', 'disabled'] as const;
export type PublicRepoPolicy = (typeof PUBLIC_REPO_POLICIES)[number];

// Why the user may not make repositories public, as an i18n key suffix;
// null if they may.
export type PublishBlock = 'public_repos_disabled' | 'public_repos_not_approved';

export function publishBlockedBy(config: Pick<Config, 'publicRepos' | 'admins'>, user: User): PublishBlock | null {
  switch (config.publicRepos) {
    case 'allowed':
      return null;
    case 'disabled':
      return 'public_repos_disabled';
    default:
      return user.publicReposApproved === true || config.admins.emails.includes(user.email) ? null : 'public_repos_not_approved';
  }
}

// Makes private the public repositories (of one owner, if given) whose
// owners may not have public repositories. Returns the changed ones.
export async function privatizeDisallowed(tx: Tx, config: Pick<Config, 'publicRepos' | 'admins'>, ownerId?: string): Promise<Repo[]> {
  const changed: Repo[] = [];
  const owners = new Map<string, User | null>();
  for (const id of await tx.list('index/public')) {
    const indexedOwner = await tx.getText(`index/public/${id}`);
    if (ownerId !== undefined && indexedOwner !== ownerId) continue;
    const repo = await tx.get<Repo>(`repos/${id}.json`);
    if (!repo) {
      tx.delete(`index/public/${id}`);
      continue;
    }
    if (repo.visibility !== 'public') continue;
    if (!owners.has(repo.ownerId)) owners.set(repo.ownerId, await tx.get<User>(`users/${repo.ownerId}.json`));
    const owner = owners.get(repo.ownerId);
    if (owner && publishBlockedBy(config, owner) === null) continue;
    repo.visibility = 'private';
    tx.put(`repos/${repo.id}.json`, repo);
    indexVisibility(tx, repo);
    changed.push(repo);
  }
  return changed;
}

export async function enforcePublicRepoPolicy(store: MetaStore, config: Pick<Config, 'publicRepos' | 'admins'>): Promise<Repo[]> {
  return store.transact(`Make repositories private as the public repository policy (${config.publicRepos}) requires`,
    (tx) => privatizeDisallowed(tx, config));
}
