import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ParamBuilder } from './scopes.js';
import { registeredTables, scopeFor } from './policies.js';
import type { Action } from './policies.js';

const actor = { userId: '11111111-1111-1111-1111-111111111111', email: 'doc@example.test' };
const ACTIONS: Action[] = ['select', 'insert', 'update', 'delete'];

describe('authorization registry', () => {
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
        assert.ok(
          !/patients\s+\w*\s*WHERE[^)]*\.email\s*=/i.test(sql),
          `${table}.${action} appears to resolve identity via patients.email`,
        );
      }
    }
  });
});
