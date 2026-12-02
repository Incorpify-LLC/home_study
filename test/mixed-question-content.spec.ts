import bankSource from '../content/mixed-question-bank.json';
import manifestSource from '../content/mixed-question-templates.json';
import migration from '../migrations/0022_mixed_question_content.sql?raw';
import { describe, expect, it } from 'vitest';

type Criterion = { id: string; description: string; marks: number };
type ResponseItem = {
	prompt: string;
	modelAnswer: string;
	criteria: Criterion[];
	rationale: string;
};
type TemplateContent = { short1: ResponseItem; short2: ResponseItem; long: ResponseItem };
type ManifestTemplate = {
	id: string;
	topicId: string;
	classLevel: string;
	subject: string;
	keptMcqs: [string, string];
};

const bank = bankSource as Record<string, TemplateContent>;
const manifest = manifestSource as { templates: ManifestTemplate[] };

const placeholder = /\b(?:todo|tbd|placeholder|insert (?:question|answer)|given data|supplied separately)\b/i;

function assertText(value: unknown): asserts value is string {
	expect(typeof value).toBe('string');
	expect((value as string).trim().length).toBeGreaterThan(0);
	expect(value).not.toMatch(placeholder);
}

describe('mixed-response content bank', () => {
	it('covers every active reviewed assignment template exactly once', () => {
		expect(manifest.templates).toHaveLength(94);
		expect(Object.keys(bank)).toHaveLength(94);
		expect(new Set(manifest.templates.map((template) => template.id)).size).toBe(94);
		expect(new Set(Object.keys(bank))).toEqual(new Set(manifest.templates.map((template) => template.id)));
	});

	it('contains two short responses and one four-part long response per template', () => {
		for (const [templateId, content] of Object.entries(bank)) {
			expect(Object.keys(content), templateId).toEqual(['short1', 'short2', 'long']);
			for (const key of ['short1', 'short2'] as const) {
				const item = content[key];
				assertText(item.prompt);
				assertText(item.modelAnswer);
				assertText(item.rationale);
				expect(item.criteria, `${templateId}/${key}`).toEqual([
					expect.objectContaining({ id: 'c1a', marks: 1 }),
					expect.objectContaining({ id: 'c1b', marks: 1 }),
				]);
				assertText(item.criteria[0].description);
				assertText(item.criteria[1].description);
			}

			const item = content.long;
			assertText(item.prompt);
			assertText(item.modelAnswer);
			assertText(item.rationale);
			expect(
				item.criteria.map(({ id, marks }) => ({ id, marks })),
				`${templateId}/long`,
			).toEqual([
				{ id: 'c1', marks: 1 },
				{ id: 'c2', marks: 1 },
				{ id: 'c3', marks: 1 },
				{ id: 'c4', marks: 1 },
			]);
			for (const [index, roman] of ['i', 'ii', 'iii', 'iv'].entries()) {
				expect(item.prompt, `${templateId}/long prompt`).toContain(`(${roman})`);
				expect(item.modelAnswer, `${templateId}/long answer`).toContain(`(${roman})`);
				assertText(item.criteria[index].description);
				expect(item.criteria[index].description, `${templateId}/long criterion ${roman}`).toContain(`(${roman})`);
			}
			expect(item.prompt, `${templateId}/long prompt`).not.toContain('(v)');
		}
	});

	it('keeps exactly two distinct MCQs and generates three written items per template', () => {
		for (const template of manifest.templates) {
			expect(template.keptMcqs).toHaveLength(2);
			expect(new Set(template.keptMcqs).size).toBe(2);
			for (const mcqId of template.keptMcqs) expect(migration).toContain(`'${mcqId.replaceAll("'", "''")}'`);
			for (const suffix of ['short-1', 'short-2', 'long-1']) {
				expect(migration).toContain(`'${template.id}-2027-${suffix}'`);
			}
		}
	});

	it('publishes a five-item 2-MCQ + 2-short + 1-long template mix', () => {
		expect(migration).toContain('-- MIXED_CONTENT_TEMPLATE_COUNT: 94');
		expect(migration).toContain('-- MIXED_CONTENT_QUESTION_COUNT: 282');
		expect(migration).toContain('-- MIXED_CONTENT_ITEM_COUNT: 470');
		for (const position of [0, 1, 2, 3, 4]) {
			expect(migration).toContain(`, ${position});`);
		}
	});
});
