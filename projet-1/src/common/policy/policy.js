'use strict';
const crypto = require('node:crypto');
const { Engine, Predicate, ExplanationKind } = require('@maelys-dev/datalog/wasm');

const KINDS = {
  edb: Predicate.edb,
  'policy-fact': Predicate.policyFact,
  idb: Predicate.idb,
  query: Predicate.idbQuery,
};

class Policy {
  static async load(domain, source, id = 'chat.v1') {
    const engine = await Engine.create({ profile: 'small' });
    try {
      engine.registerDomain(domain.name,
        domain.predicates.map(([name, arity, kind]) => {
          if (!KINDS[kind]) throw new Error(`sorte de prédicat inconnue : ${kind}`);
          return KINDS[kind](name, arity);
        }), domain.atoms);
      return new Policy(engine, engine.loadInlineRuleset(domain.name, id, source), source, id);
    } catch (error) { engine.close(); throw error; }
  }

  constructor(engine, ruleset, source, id) {
    this.engine = engine;
    this.id = id;
    this.source = source;
    this.fingerprint = ruleset.fingerprint;
    this.sha256 = crypto.createHash('sha256').update(source).digest('hex');
    this.input = ruleset.edb();
    this.session = ruleset.prepare({ explanations: ExplanationKind.TRUE | ExplanationKind.FALSE });
  }

  decide(request, facts) {
    const { user, action, group = '-', dest = '-' } = request;
    const terms = [user, action, group, dest];
    this.input.reset();
    this.input.addFacts([{ predicate: 'request', terms }, ...facts]);
    const result = this.session.solve(this.input);
    try {
      const allowed = result.containsFact('allow', terms);
      return {
        allowed,
        recipients: allowed ? result.enumeratePredicateFacts('deliver', 1).map(([name]) => name) : [],
        obstacles: allowed ? [] : readObstacles(result.explainFalse('allow', terms)),
      };
    } finally { result.close(); }
  }

  close() { this.engine.close(); }
}

function readObstacles(document) {
  const obstacles = [];
  let rule = null; let depth = 0;
  for (const line of document.split('\n')) {
    const diagnostic = /^diagnostic=\d+ rule=(\d+) depth=(\d+)/.exec(line);
    if (diagnostic) { rule = Number(diagnostic[1]); depth = Number(diagnostic[2]); continue; }
    const kind = /^obstacle=([a-z-]+)/.exec(line);
    if (!kind) continue;
    const pattern = /pattern="([a-z_]+)"\(([^)]*)\)/.exec(line);
    const comparison = /lhs=(\S+) op=(\S+) rhs=(\S+)/.exec(line);
    obstacles.push({
      rule, depth, kind: kind[1],
      predicate: pattern ? pattern[1] : null,
      terms: pattern ? pattern[2].split(',').map((term) => term.replace(/^"|"$/g, '')) : [],
      comparison: comparison ? { left: comparison[1], op: comparison[2], right: comparison[3] } : null,
    });
  }
  return obstacles;
}

module.exports = { Policy, readObstacles };