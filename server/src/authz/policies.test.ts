import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ParamBuilder } from './scopes.js';
import { registeredTables, scopeFor } from './policies.js';
import type { Action } from './policies.js';

const actor = { userId: '11111111-1111-1111-1111-111111111111', email: 'doc@example.test' };
const ACTIONS: Action[] = ['select', 'insert', 'update', 'delete'];

describe('authorization registry', () => {
  it('keeps clinical completion records out of the generic data API', () => {
    for (const table of ['care_cases','care_case_tasks','care_catalog','result_message_releases','result_contact_work','practice_work_items','practice_work_events','practice_work_configs','care_delegate_grants']) {
      assert.equal(registeredTables().includes(table),false);
      for(const action of ACTIONS) assert.equal(scopeFor(table,action,'t',actor,new ParamBuilder()),'false');
    }
  });
  it('denies unknown tables for every action', () => {
    for (const action of ACTIONS) {
      const p = new ParamBuilder();
      assert.equal(
        scopeFor('some_table_nobody_registered', action, 't', actor, p),
        'false',
        `unknown table must deny on ${action}`,
      );
    }
  });

  it('denies unlisted actions on known tables', () => {
    // audit_logs is append-only: the registry declares select and insert only.
    const p = new ParamBuilder();
    assert.equal(scopeFor('audit_logs', 'update', 't', actor, p), 'false');
    assert.equal(scopeFor('audit_logs', 'delete', 't', actor, p), 'false');
  });

  it('never interpolates actor values into SQL', () => {
    // Everything the actor controls must arrive as a bind parameter. If a user
    // id or email appears literally in the generated SQL, a scope is building
    // strings and is an injection risk.
    for (const table of registeredTables()) {
      for (const action of ACTIONS) {
        const p = new ParamBuilder();
        const sql = scopeFor(table, action, 't', actor, p);
        assert.ok(
          !sql.includes(actor.userId),
          `${table}.${action} interpolated the user id into SQL`,
        );
        assert.ok(
          !sql.includes(actor.email),
          `${table}.${action} interpolated the email into SQL`,
        );
      }
    }
  });

  it('gates patient access to lab results on release', () => {
    const p = new ParamBuilder();
    const sql = scopeFor('lab_results', 'select', 't', actor, p);
    assert.ok(
      sql.includes('released_to_patient'),
      'the portal read path for lab_results must remain gated on release',
    );
  });

  it('resolves portal identity through portal accounts, never patients.email', () => {
    // patients.email has no uniqueness constraint; resolving through it let
    // household members read each other's records. That regression must not
    // reappear in the application layer after being fixed in RLS.
    for (const table of registeredTables()) {
      for (const action of ACTIONS) {
        const p = new ParamBuilder();
        const sql = scopeFor(table, action, 't', actor, p);
        if (sql.includes('ppa.email')) {
          assert.ok(
            sql.includes('patient_portal_accounts'),
            `${table}.${action} matches on an email without going through patient_portal_accounts`,
          );
        }
        // Specifically: whatever alias is bound to the patients table itself
        // must never have ITS OWN .email compared against anything. A scope
        // is free to join through patients for an unrelated column (e.g.
        // isOwnPortalPhysician resolves physician_id that way, still
        // ultimately gated on ppa.email above) — that's a different alias's
        // .email and is exactly the pattern this test wants to keep allowing.
        const patientsAlias = sql.match(/\bpatients\s+(\w+)\b/i)?.[1];
        if (patientsAlias) {
          const resolvesOwnEmail = new RegExp(`\\b${patientsAlias}\\.email\\s*=`, 'i');
          assert.ok(
            !resolvesOwnEmail.test(sql),
            `${table}.${action} appears to resolve identity via patients.email`,
          );
        }
      }
    }
  });

  it('registers every table the frontend actually queries via .from()', () => {
    // Found the hard way: 62 of 79 tables the frontend calls .from() on were
    // missing from this registry, discovered only by clicking through the
    // real UI in a browser — every one 403'd with "No such resource" despite
    // isTableExposed() silently making that look like "not implemented yet"
    // rather than "forgotten." A table absent from src/ entirely (renamed,
    // dropped) failing this test is a prompt to remove its registry entry
    // too, not a bug in the test.
    const srcDir = fileURLToPath(new URL('../../../src', import.meta.url));
    const queried = new Set<string>();
    const pattern = /\.from\((['"])([a-z_]+)\1\)/g;

    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules') continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          const text = readFileSync(full, 'utf8');
          for (const match of text.matchAll(pattern)) queried.add(match[2]!);
        }
      }
    };
    walk(srcDir);

    assert.ok(queried.size > 0, 'expected to find at least one .from() call under src/ — check the path');

    const registered = new Set(registeredTables());
    const missing = [...queried].filter((t) => !registered.has(t)).sort();
    assert.deepEqual(missing, [], `tables queried by the frontend but absent from the authz registry: ${missing.join(', ')}`);
  });
});
