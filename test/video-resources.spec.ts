import { applyD1Migrations, env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import videoManifest from '../content/assignment-videos.json';

declare module 'cloudflare:test' {
	interface ProvidedEnv {
		TEST_MIGRATIONS: D1Migration[];
	}
}

describe('assignment video resources', () => {
	beforeAll(async () => {
		await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
	});

	it('gives every reviewed assignment exactly one reviewed YouTube video', async () => {
		const result = await env.DB.prepare(
			`SELECT assignment_templates.id,
			        assignment_templates.title AS assignmentTitle,
			        COUNT(assignment_video_resources.template_id) AS videoCount,
			        MAX(assignment_video_resources.youtube_video_id) AS videoId,
			        MAX(assignment_video_resources.video_title) AS videoTitle,
			        MAX(assignment_video_resources.channel_title) AS channelTitle,
			        MAX(assignment_video_resources.canonical_url) AS canonicalUrl,
			        MAX(assignment_video_resources.minimum_height) AS minimumHeight
			 FROM assignment_templates
			 LEFT JOIN assignment_video_resources
			   ON assignment_video_resources.template_id = assignment_templates.id
			  AND assignment_video_resources.active = 1
			 WHERE assignment_templates.review_status = 'reviewed'
			 GROUP BY assignment_templates.id, assignment_templates.title
			 ORDER BY assignment_templates.id`,
		).all<{
			id: string;
			assignmentTitle: string;
			videoCount: number;
			videoId: string | null;
			videoTitle: string | null;
			channelTitle: string | null;
			canonicalUrl: string | null;
			minimumHeight: number | null;
		}>();

		expect(result.results.length).toBeGreaterThan(0);
		for (const row of result.results) {
			expect(row.videoCount, row.id).toBe(1);
			expect(row.videoId, row.id).toMatch(/^[A-Za-z0-9_-]{11}$/);
			expect(row.videoTitle?.length, row.id).toBeGreaterThan(0);
			expect(row.channelTitle?.length, row.id).toBeGreaterThan(0);
			expect(row.canonicalUrl, row.id).toBe(`https://www.youtube.com/watch?v=${row.videoId}`);
			expect(row.minimumHeight, row.id).toBeGreaterThanOrEqual(720);
		}
	});

	it('stores only privacy-enhanced embeddable identifiers, never arbitrary embed HTML', async () => {
		const result = await env.DB.prepare(
			`SELECT youtube_video_id, canonical_url
			 FROM assignment_video_resources
			 WHERE active = 1`,
		).all<{ youtube_video_id: string; canonical_url: string }>();
		for (const row of result.results) {
			expect(row.youtube_video_id).toMatch(/^[A-Za-z0-9_-]{11}$/);
			expect(row.canonical_url).toBe(`https://www.youtube.com/watch?v=${row.youtube_video_id}`);
			expect(row.canonical_url).not.toContain('<');
		}
	});

	it('keeps the audited manifest identical to the deployed migration rows', async () => {
		const result = await env.DB.prepare(
			`SELECT template_id AS templateId,
			        youtube_video_id AS youtubeVideoId,
			        video_title AS videoTitle,
			        channel_title AS channelTitle,
			        canonical_url AS canonicalUrl,
			        duration_seconds AS durationSeconds,
			        verified_max_height AS verifiedMaxHeight,
			        reviewed_at AS reviewedAt
			 FROM assignment_video_resources
			 WHERE active = 1
			 ORDER BY template_id`,
		).all<{
			templateId: string;
			youtubeVideoId: string;
			videoTitle: string;
			channelTitle: string;
			canonicalUrl: string;
			durationSeconds: number;
			verifiedMaxHeight: number;
			reviewedAt: string;
		}>();

		const expected = videoManifest.assignments
			.map((item) => ({
				templateId: item.templateId,
				youtubeVideoId: item.youtubeVideoId,
				videoTitle: item.videoTitle,
				channelTitle: item.channelTitle,
				canonicalUrl: item.canonicalUrl,
				durationSeconds: item.durationSeconds,
				verifiedMaxHeight: item.verifiedMaxHeight,
				reviewedAt: videoManifest.reviewedAt,
			}))
			.sort((left, right) => left.templateId.localeCompare(right.templateId));
		expect(result.results).toEqual(expected);
	});
});
