/**
 * Response letter generator
 * Extract comments and replies from markdown files for journal resubmission
 */

import * as fs from 'fs';
import * as path from 'path';
import { getComments } from './annotations.js';
import { threadParents, trailingAnchor } from './comment-threads.js';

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
 * The line a comment starts on, with every comment taken out.
 */
function commentContext(text: string, start: number, end: number): string {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const lineBreak = text.indexOf('\n', end);
  const line = text.slice(lineStart, lineBreak === -1 ? text.length : lineBreak);
  const context = line.replace(/\{>>[\s\S]+?<<\}/g, '').trim();
  return context.slice(0, 100) + (context.length > 100 ? '...' : '');
}

/**
 * Parse the comments of a text into threads: each comment with its replies.
 *
 * A reply is a comment that carries the reply marker
 * (`{>>Reviewer: comment<<}{>>↪ Author: reply<<}`) or, in a text without any
 * marker, directly follows the comment it answers
 * (`{>>Reviewer: comment<<} {>>Author: reply<<}`). Two comments with text
 * between them are separate comments, also on one line. Comments without an
 * author are left out.
 */
export function parseCommentsWithReplies(text: string, file: string = ''): CommentWithReplies[] {
  const all = getComments(text);
  const spans = all.map((c) => {
    const commentEnd = c.position + c.match.length;
    return {
      start: c.position,
      end: trailingAnchor(text, commentEnd)?.endIdx ?? commentEnd,
      isReply: c.isReply === true,
    };
  });
  const parents = threadParents(text, spans);

  const threads = new Map<number, number[]>();
  parents.forEach((parent, i) => {
    if (parent === null) threads.set(i, [i]);
    else threads.get(parent)?.push(i);
  });

  const comments: CommentWithReplies[] = [];
  for (const members of threads.values()) {
    const authored = members.filter((i) => all[i]!.author && all[i]!.content);
    const [first, ...rest] = authored;
    if (first === undefined) continue;
    const root = all[first]!;
    comments.push({
      author: root.author ?? '',
      text: root.content,
      replies: rest.map((i) => ({ author: all[i]!.author ?? '', text: all[i]!.content })),
      context: commentContext(text, spans[first]!.start, spans[first]!.end),
      file,
      line: root.line,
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
 * The comments a response letter answers: all but the author's own and those
 * of the Claude assistant, whose author name is exactly "Claude". A reviewer
 * whose name contains either name is kept.
 */
export function reviewerComments(comments: CommentWithReplies[], authorName: string): CommentWithReplies[] {
  const own = new Set(['claude', authorName.toLowerCase()]);
  return comments.filter((c) => !own.has(c.author.toLowerCase()));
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
  const listed = reviewerComments(comments, authorName);
  const grouped = groupByReviewer(listed);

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
    const fromReviewer = grouped.get(reviewer)!;
    lines.push(`## ${reviewer}`);
    lines.push('');

    for (let i = 0; i < fromReviewer.length; i++) {
      const c = fromReviewer[i];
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
