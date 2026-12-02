-- Board-format question mix: constructed-response question types.
--
-- ICSE/ISC papers combine 1-mark objective items with short structured
-- answers and long structured/essay answers, but the questions table only
-- admitted objective types. question_type gains 'short_response' and
-- 'long_response'. D1 enforces foreign keys at all times (PRAGMA
-- foreign_keys is ignored), so the CHECK constraint is widened with the
-- standard rename dance: every referencing table is rebuilt against the new
-- questions table before the old one is dropped, and every copied row is
-- FK-validated at insert time. Existing rows and all historical data are
-- preserved unchanged. Marks already exist (0018) and carry over.

-- 1. Move the old questions table aside. Referencing tables
--    (assignment_items, attempts, assignment_template_items,
--    assignment_responses, question_solution_checks) follow it or keep the
--    name; both outcomes are handled by the rebuild below.
ALTER TABLE questions RENAME TO questions_old;

-- 2. New questions table with the widened CHECK, full data copy.
CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL REFERENCES curriculum_topics(id),
  question_type TEXT NOT NULL
    CHECK (question_type IN ('single_choice', 'multiple_select', 'numeric', 'matching', 'ordering', 'short_response', 'long_response')),
  prompt TEXT NOT NULL,
  options_json TEXT,
  answer_json TEXT NOT NULL,
  rationale TEXT NOT NULL,
  difficulty INTEGER NOT NULL CHECK (difficulty BETWEEN 1 AND 5),
  requires_rough_work INTEGER NOT NULL DEFAULT 0 CHECK (requires_rough_work IN (0, 1)),
  review_status TEXT NOT NULL DEFAULT 'draft'
    CHECK (review_status IN ('draft', 'reviewed', 'retired')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  marks INTEGER NOT NULL DEFAULT 1 CHECK (marks BETWEEN 1 AND 5)
);

INSERT INTO questions
  (id, topic_id, question_type, prompt, options_json, answer_json, rationale, difficulty, requires_rough_work, review_status, version, created_at, marks)
SELECT id, topic_id, question_type, prompt, options_json, answer_json, rationale, difficulty, requires_rough_work, review_status, version, created_at, marks
FROM questions_old;

-- 3. Rebuild the direct referencing tables against the new questions table.

-- 3a. assignment_items (no dependents).
CREATE TABLE assignment_items_new (
  assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES questions(id),
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (assignment_id, question_id),
  UNIQUE (assignment_id, position)
);
INSERT INTO assignment_items_new SELECT assignment_id, question_id, position FROM assignment_items;
DROP TABLE assignment_items;
ALTER TABLE assignment_items_new RENAME TO assignment_items;

-- 3b. assignment_template_items (no dependents).
CREATE TABLE assignment_template_items_new (
  template_id TEXT NOT NULL REFERENCES assignment_templates(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES questions(id),
  position INTEGER NOT NULL CHECK (position >= 0),
  PRIMARY KEY (template_id, question_id),
  UNIQUE (template_id, position)
);
INSERT INTO assignment_template_items_new SELECT template_id, question_id, position FROM assignment_template_items;
DROP TABLE assignment_template_items;
ALTER TABLE assignment_template_items_new RENAME TO assignment_template_items;

-- 3c. assignment_responses (no dependents).
CREATE TABLE assignment_responses_new (
  assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES questions(id),
  answer_json TEXT NOT NULL,
  confidence INTEGER CHECK (confidence BETWEEN 1 AND 5),
  elapsed_seconds INTEGER CHECK (elapsed_seconds >= 0),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (assignment_id, question_id)
);
INSERT INTO assignment_responses_new
  SELECT assignment_id, question_id, answer_json, confidence, elapsed_seconds, updated_at FROM assignment_responses;
DROP TABLE assignment_responses;
ALTER TABLE assignment_responses_new RENAME TO assignment_responses;

-- 3d. question_solution_checks (no dependents).
CREATE TABLE question_solution_checks_new (
  question_id TEXT PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
  expected_answer_text TEXT NOT NULL,
  verification_method TEXT NOT NULL CHECK (verification_method IN ('calculation', 'concept_check', 'source_check')),
  verification_notes TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('verified', 'rejected')),
  verified_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
);
INSERT INTO question_solution_checks_new
  SELECT question_id, expected_answer_text, verification_method, verification_notes, status, verified_at, version
  FROM question_solution_checks;
DROP TABLE question_solution_checks;
ALTER TABLE question_solution_checks_new RENAME TO question_solution_checks;

-- 3e. attempts has dependents (mastery_events, uploads): rename it first so
--     they follow, then rebuild it, then rebuild them against the new table,
--     then drop the old copy.
ALTER TABLE attempts RENAME TO attempts_old;

CREATE TABLE attempts (
  id TEXT PRIMARY KEY,
  assignment_id TEXT NOT NULL REFERENCES assignments(id),
  question_id TEXT NOT NULL REFERENCES questions(id),
  answer_json TEXT NOT NULL,
  objective_score REAL,
  final_score REAL,
  confidence INTEGER CHECK (confidence BETWEEN 1 AND 5),
  elapsed_seconds INTEGER CHECK (elapsed_seconds >= 0),
  submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at TEXT
);
INSERT INTO attempts
  (id, assignment_id, question_id, answer_json, objective_score, final_score, confidence, elapsed_seconds, submitted_at, reviewed_at)
SELECT id, assignment_id, question_id, answer_json, objective_score, final_score, confidence, elapsed_seconds, submitted_at, reviewed_at
FROM attempts_old;

-- The old table still owns the index names; free them for the new table.
DROP INDEX attempts_assignment;
DROP INDEX attempts_assignment_question;
CREATE INDEX attempts_assignment ON attempts (assignment_id, submitted_at);
CREATE UNIQUE INDEX attempts_assignment_question ON attempts (assignment_id, question_id);

-- mastery_events now references attempts_old; rebuild it against attempts.
CREATE TABLE mastery_events_new (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES student_profiles(user_id),
  topic_id TEXT NOT NULL REFERENCES curriculum_topics(id),
  state TEXT NOT NULL
    CHECK (state IN ('not_assessed', 'introduced', 'developing', 'practised', 'secure', 'mastered', 'needs_review')),
  evidence_attempt_id TEXT REFERENCES attempts(id),
  occurred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO mastery_events_new
  SELECT id, student_id, topic_id, state, evidence_attempt_id, occurred_at FROM mastery_events;
DROP INDEX mastery_student_topic;
DROP TABLE mastery_events;
ALTER TABLE mastery_events_new RENAME TO mastery_events;
CREATE INDEX mastery_student_topic ON mastery_events (student_id, topic_id, occurred_at);

-- uploads references attempts_old as well; rebuild it against attempts.
CREATE TABLE uploads_new (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL UNIQUE,
  media_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0),
  uploaded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT
);
INSERT INTO uploads_new
  SELECT id, attempt_id, r2_key, media_type, byte_size, uploaded_at, deleted_at FROM uploads;
DROP TABLE uploads;
ALTER TABLE uploads_new RENAME TO uploads;

-- Nothing references attempts_old any more.
DROP TABLE attempts_old;

-- 4. Nothing references questions_old any more.
DROP TABLE questions_old;
