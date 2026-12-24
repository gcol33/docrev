/**
 * Core commands: review, strip, status
 *
 * Basic annotation operations for track changes workflow.
 */

import type { Command } from 'commander';
import type { Comment } from '../types.js';
import { commentAuthorLabel } from '../comment-threads.js';
import {
  chalk,
  fs,
  path,
  fmt,
  quietMode,
  jsonMode,
  jsonOutput,
  findFiles,
  parseAnnotations,
  stripAnnotations,
  countAnnotations,
  getComments,
  interactiveReview,
  exitWithError,
  getFileNotFoundSuggestions,
  loadAnnotated,
  readAnnotatedInput,
  requireEditableMarkdown,
  InputError,
} from './context.js';

interface StripOptions {
  output?: string;
  keepComments?: boolean;
}

/**
 * Register core commands with the program
 */
export function register(program: Command): void {
  // ==========================================================================
  // REVIEW command - Interactive track change review
  // ==========================================================================

  program
    .command('review')
    .description('Interactively review and accept/reject track changes')
    .argument('<file>', 'Markdown file to review')
    .action(async (file: string) => {
      // Review writes accepted/rejected text back to the same path; a .docx
      // cannot hold CriticMarkup, so refuse it with a pointer to `docrev import`.
      requireEditableMarkdown(file, 'Markdown file');

      const text = fs.readFileSync(file, 'utf-8');
      const result = await interactiveReview(text);

      if (result.accepted > 0 || result.rejected > 0) {
        // Confirm save
        const rl = await import('readline');
        const readline = rl.createInterface({
          input: process.stdin,
          output: process.stdout,
        });

        readline.question(chalk.cyan(`\nSave changes to ${file}? [y/N] `), (answer) => {
          readline.close();
          if (answer.toLowerCase() === 'y') {
            fs.writeFileSync(file, result.text, 'utf-8');
            console.log(chalk.green(`Saved ${file}`));
          } else {
            console.log(chalk.yellow('Changes not saved.'));
          }
        });
      }
    });

  // ==========================================================================
  // STRIP command - Remove annotations
  // ==========================================================================

  program
    .command('strip')
    .description('Strip annotations, outputting clean Markdown')
    .argument('<file>', 'Markdown file to strip')
    .option('-o, --output <file>', 'Output file (default: stdout)')
    .option('-c, --keep-comments', 'Keep comment annotations')
    .action(async (file: string, options: StripOptions) => {
      // Reads the input (a .docx is converted to CriticMarkup first) and writes
      // clean text to stdout or --output, never back to the input file.
      const text = await loadAnnotated(file, 'Markdown file');
      const clean = stripAnnotations(text, { keepComments: options.keepComments });

      if (options.output) {
        fs.writeFileSync(options.output, clean, 'utf-8');
        console.error(chalk.green(`Written to ${options.output}`));
      } else {
        process.stdout.write(clean);
      }
    });

  // ==========================================================================
  // STATUS command - Show annotation statistics
  // ==========================================================================

  program
    .command('status')
    .alias('s')
    .description('Show project overview or file annotation statistics')
    .argument('[file]', 'Markdown file to analyze (default: project overview)')
    .action(async (file?: string) => {
      // If a specific file is given, show its annotations
      if (file) {
        if (!fs.existsSync(file)) {
          if (jsonMode) {
            jsonOutput({ error: `File not found: ${file}` });
            return;
          }
          exitWithError(`File not found: ${file}`, getFileNotFoundSuggestions(file));
        }

        // Route .docx through the OOXML reader so real track changes and
        // comments are counted, instead of regexing the binary ZIP (#8).
        let text: string;
        try {
          text = await readAnnotatedInput(file);
        } catch (err) {
          if (err instanceof InputError) {
            if (jsonMode) {
              jsonOutput({ error: err.message });
              return;
            }
            exitWithError(err.message, err.suggestions);
          }
          throw err;
        }
        const counts = countAnnotations(text);
        const comments = getComments(text);

        if (jsonMode) {
          jsonOutput({
            file: path.basename(file),
            annotations: counts,
            comments: comments.map((c) => ({
              author: c.author || null,
              content: c.content,
              line: c.line,
              resolved: c.resolved || false,
            })),
          });
          return;
        }

        if (counts.total === 0) {
          console.log(fmt.status('success', 'No annotations found.'));
          return;
        }

        console.log(fmt.header(`Annotations in ${path.basename(file)}`));
        console.log();

        // Build stats table
        const rows: string[][] = [];
        if (counts.inserts > 0) rows.push([chalk.green('+'), 'Insertions', chalk.green(counts.inserts.toString())]);
        if (counts.deletes > 0) rows.push([chalk.red('-'), 'Deletions', chalk.red(counts.deletes.toString())]);
        if (counts.substitutes > 0) rows.push([chalk.yellow('~'), 'Substitutions', chalk.yellow(counts.substitutes.toString())]);
        if (counts.comments > 0) rows.push([chalk.blue('#'), 'Comments', chalk.blue(counts.comments.toString())]);
        rows.push([chalk.dim('Σ'), chalk.dim('Total'), chalk.dim(counts.total.toString())]);

        console.log(fmt.table(['', 'Type', 'Count'], rows, { align: ['center', 'left', 'right'] }));

        // List comments with authors in a table
        if (comments.length > 0) {
          console.log();
          console.log(fmt.header('Comments'));
          console.log();

          const commentRows = comments.map((c, i: number) => [
            chalk.dim((i + 1).toString()),
            c.author ? chalk.blue(commentAuthorLabel(c)) : chalk.dim('Anonymous'),
            c.content.length > 45 ? c.content.slice(0, 45) + '...' : c.content,
            chalk.dim(`L${c.line}`),
          ]);

          console.log(fmt.table(['#', 'Author', 'Comment', 'Line'], commentRows, {
            align: ['right', 'left', 'left', 'right'],
          }));
        }
        return;
      }

      // Project overview mode
      // Find all markdown files
      const mdFiles = findFiles('.md');
      if (mdFiles.length === 0) {
        if (jsonMode) {
          jsonOutput({ error: 'No markdown files found', files: [] });
        } else {
          console.log(fmt.status('warning', 'No markdown files found in current directory.'));
        }
        return;
      }

      // Gather stats across all files
      let totalWords = 0;
      let totalComments = 0;
      let pendingComments = 0;
      let totalInserts = 0;
      let totalDeletes = 0;
      let totalSubstitutes = 0;
      const fileStats: Array<{
        file: string;
        words: number;
        inserts: number;
        deletes: number;
        substitutions: number;
        comments: number;
        pending: number;
      }> = [];

      for (const f of mdFiles) {
        const text = fs.readFileSync(f, 'utf-8');
        const counts = countAnnotations(text);
        const comments = getComments(text);
        const pending = comments.filter((c) => c.resolved === false).length;

        // Simple word count (excluding annotations)
        const stripped = stripAnnotations(text);
        const words = stripped.split(/\s+/).filter(w => w.length > 0).length;

        totalWords += words;
        totalComments += comments.length;
        pendingComments += pending;
        totalInserts += counts.inserts;
        totalDeletes += counts.deletes;
        totalSubstitutes += counts.substitutes;

        if (counts.total > 0 || words > 0) {
          fileStats.push({
            file: f,
            words,
            inserts: counts.inserts,
            deletes: counts.deletes,
            substitutions: counts.substitutes,
            comments: comments.length,
            pending,
          });
        }
      }

      // JSON output
      if (jsonMode) {
        const docxFiles = findFiles('.docx');
        const latestDocx = docxFiles.length > 0
          ? docxFiles
              .map(f => ({ name: f, mtime: fs.statSync(f).mtime }))
              .sort((a, b) => b.mtime.getTime() - a.mtime.getTime())[0]
          : null;

        jsonOutput({
          summary: {
            words: totalWords,
            files: mdFiles.length,
            comments: totalComments,
            pendingComments,
            insertions: totalInserts,
            deletions: totalDeletes,
            substitutions: totalSubstitutes,
          },
          files: fileStats,
          latestDocx: latestDocx ? { name: latestDocx.name, mtime: latestDocx.mtime.toISOString() } : null,
        });
        return;
      }

      // Normal output
      console.log(fmt.header('Project Status'));
      console.log();

      // Summary
      console.log(`  ${chalk.bold(totalWords.toLocaleString())} words across ${mdFiles.length} files`);

      if (totalComments > 0) {
        console.log(`  ${chalk.blue(totalComments.toString())} comments (${chalk.yellow(pendingComments.toString())} pending)`);
      }

      const totalChanges = totalInserts + totalDeletes + totalSubstitutes;
      if (totalChanges > 0) {
        console.log(`  ${chalk.green(`+${totalInserts}`)} insertions, ${chalk.red(`-${totalDeletes}`)} deletions, ${chalk.yellow(`~${totalSubstitutes}`)} substitutions`);
      }

      // Per-file breakdown if there are annotations
      if (totalChanges > 0 || totalComments > 0) {
        console.log();
        const rows = fileStats
          .filter(f => f.inserts + f.deletes + f.substitutions + f.comments > 0)
          .map(f => [
            f.file,
            f.words.toLocaleString(),
            f.inserts > 0 ? chalk.green(`+${f.inserts}`) : chalk.dim('-'),
            f.deletes > 0 ? chalk.red(`-${f.deletes}`) : chalk.dim('-'),
            f.substitutions > 0 ? chalk.yellow(`~${f.substitutions}`) : chalk.dim('-'),
            f.pending > 0 ? chalk.yellow(f.pending.toString()) : (f.comments > 0 ? chalk.dim(f.comments.toString()) : chalk.dim('-')),
          ]);

        if (rows.length > 0) {
          console.log(fmt.table(
            ['File', 'Words', 'Ins', 'Del', 'Sub', 'Cmt'],
            rows,
            { align: ['left', 'right', 'right', 'right', 'right', 'right'] }
          ));
        }
      }

      // Check for recent docx files
      const docxFiles = findFiles('.docx');
      if (docxFiles.length > 0) {
        const sorted = docxFiles
          .map(f => ({ name: f, mtime: fs.statSync(f).mtime }))
          .sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
        const latest = sorted[0];
        const age = Date.now() - latest.mtime.getTime();
        const ageStr = age < 3600000 ? `${Math.round(age / 60000)}m ago` :
                       age < 86400000 ? `${Math.round(age / 3600000)}h ago` :
                       `${Math.round(age / 86400000)}d ago`;
        console.log();
        console.log(chalk.dim(`  Latest DOCX: ${latest.name} (${ageStr})`));
      }
    });
}
