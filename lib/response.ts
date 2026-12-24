/**
 * Response letter generator
 * Extract comments and replies from markdown files for journal resubmission
 */

import * as fs from 'fs';
import * as path from 'path';

interface Reply {
  author: string;
  text: string;
}

interface CommentWithReplies {
  author: string;
  text: string;
  replies: Reply[];
  context: string;
  file: string;
  line: number;
}

interface ResponseOptions {
  title?: string;
  authorName?: string;
  includeContext?: boolean;
  includeLocation?: boolean;
}

/**
 * Parse a comment with potential replies
 * Format: {>>Author: comment<<} {>>Reply Author: reply<<}
 */
export function parseCommentsWithReplies(text: string, file: string = ''): CommentWithReplies[] {
  const comments: CommentWithReplies[] = [];
  const lines = text.split('\n');

  // Each comment is matched up to its own closing marker and then split at the
  // first colon, so the text may hold any character ("p < 0.05") and a comment
  // without an author cannot run on into the next one.
  const commentPattern = /\{>>(.+?)<<\}/g;
  const authored = /^([^:]+):\s*([\s\S]+)$/;

  for (let lineNum = 0; lineNum < lines.length; lineNum++) {
    const line = lines[lineNum];
    if (!line) continue;
    const matches = [...line.matchAll(commentPattern)]
      .map(m => (m[1] ?? '').match(authored))
      .filter((m): m is RegExpMatchArray => m !== null);

    if (matches.length === 0) continue;

    // Get context (surrounding text without comments)
    const contextLine = line.replace(/\{>>[\s\S]+?<<\}/g, '').trim();
    const context = contextLine.slice(0, 100) + (contextLine.length > 100 ? '...' : '');

    // First match is the original comment, rest are replies
    const [first, ...rest] = matches;
    if (!first || !first[1] || !first[2]) continue;

    comments.push({
      author: first[1].trim(),
      text: first[2].trim(),
      replies: rest.map(m => ({
        author: m[1]?.trim() || '',
        text: m[2]?.trim() || '',
      })),
      context,
      file,
      line: lineNum + 1,
    });
  }

  return comments;
}

/**
 * Group comments by reviewer
 */
export function groupByReviewer(comments: CommentWithReplies[]): Map<string, CommentWithReplies[]> {
  const grouped = new Map<string, CommentWithReplies[]>();

  for (const comment of comments) {
    const reviewer = comment.author;
    if (!grouped.has(reviewer)) {
      grouped.set(reviewer, []);
    }
    grouped.get(reviewer)!.push(comment);
  }

  return grouped;
}

/**
 * Generate response letter in Markdown format
 */
export function generateResponseLetter(comments: CommentWithReplies[], options: ResponseOptions = {}): string {
  const {
    title = 'Response to Reviewers',
    authorName = 'Author',
    includeContext = true,
    includeLocation = true,
  } = options;

  const lines: string[] = [];
  lines.push(`# ${title}`);
  lines.push('');
  lines.push(`We thank the reviewers for their constructive feedback. Below we address each comment.`);
  lines.push('');

  // Group by reviewer
  const grouped = groupByReviewer(comments);

  // Sort reviewers (put known reviewer names first, then others)
  const reviewers = [...grouped.keys()].sort((a, b) => {
    // "Reviewer" names first, then alphabetical
    const aIsReviewer = a.toLowerCase().includes('reviewer');
    const bIsReviewer = b.toLowerCase().includes('reviewer');
    if (aIsReviewer && !bIsReviewer) return -1;
    if (!aIsReviewer && bIsReviewer) return 1;
    return a.localeCompare(b);
  });

  for (const reviewer of reviewers) {
    // Skip if this is the author's own comments (replies)
    if (reviewer.toLowerCase() === authorName.toLowerCase()) continue;
    if (reviewer.toLowerCase() === 'claude') continue;

    const reviewerComments = grouped.get(reviewer)!;
    lines.push(`## ${reviewer}`);
    lines.push('');

    for (let i = 0; i < reviewerComments.length; i++) {
      const c = reviewerComments[i];
      if (!c) continue;

      lines.push(`### Comment ${i + 1}`);
      if (includeLocation) {
        lines.push(`*${c.file}:${c.line}*`);
      }
      lines.push('');

      // Original comment
      lines.push(`> **${c.author}:** ${c.text}`);
      lines.push('');

      // Context if available
      if (includeContext && c.context) {
        lines.push(`*Context:* "${c.context}"`);
        lines.push('');
      }

      // Replies
      if (c.replies.length > 0) {
        lines.push('**Response:**');
        lines.push('');
        for (const reply of c.replies) {
          lines.push(`${reply.text}`);
        }
      } else {
        lines.push('**Response:**');
        lines.push('');
        lines.push('*[TODO: Add response]*');
      }
      lines.push('');
      lines.push('---');
      lines.push('');
    }
  }

  // Summary stats
  const listed = comments.filter(c =>
    c.author.toLowerCase() !== 'claude' &&
    c.author.toLowerCase() !== authorName.toLowerCase()
  );
  const totalComments = listed.length;
  const answered = listed.filter(c => c.replies.length > 0).length;

  lines.push('## Summary');
  lines.push('');
  lines.push(`- Total comments: ${totalComments}`);
  lines.push(`- Addressed: ${answered}`);
  lines.push(`- Pending: ${totalComments - answered}`);

  return lines.join('\n');
}

/**
 * Collect comments from multiple files
 */
export async function collectComments(files: string[]): Promise<CommentWithReplies[]> {
  const { readAnnotatedInput } = await import('./input.js');
  const allComments: CommentWithReplies[] = [];

  for (const file of files) {
    if (!fs.existsSync(file)) continue;

    // Route each file through the shared reader so a returned `.docx` is
    // converted to CriticMarkup first, rather than regexing the binary ZIP.
    const text = await readAnnotatedInput(file);
    const comments = parseCommentsWithReplies(text, path.basename(file));
    allComments.push(...comments);
  }

  return allComments;
}
