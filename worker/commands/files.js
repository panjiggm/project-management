import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { cleanName } from '../../shared/files.js';
import { findFile, findTask, missing } from '../access.js';
import { file } from '../db/schema.js';
import { id } from './fields.js';

export const fileName = z.string('Give the file a name').transform(cleanName).pipe(z.string().min(1, 'Give the file a name'));

/* Changes one file. "values" gets the rest of the payload, and the file as it is now. */
const onFile = (shape, values, opt) => ({
  payload: z.strictObject({ id, ...shape }),
  async run(ctx, { id: fileId, ...rest }) {
    const found = await findFile(ctx, fileId, 'edit', opt);
    ctx.write(
      ctx.db
        .update(file)
        .set(await values(ctx, rest, found))
        .where(eq(file.id, fileId)),
    );
    ctx.changed('file', fileId, { projectId: found.projectId });
  },
});

/* New contents come in through worker/routes/files.js. */
export const fileCommands = {
  'file.rename': onFile({ name: fileName }, (_, { name }) => ({ name })),
  'file.setTask': onFile({ task: id.nullable() }, async (ctx, { task }, { projectId }) => {
    if (task && (await findTask(ctx, task, 'edit')).projectId !== projectId) throw missing('task');
    return { taskId: task };
  }),
  'file.delete': onFile({}, ctx => ({ deletedAt: ctx.now })),
  'file.restore': onFile({}, () => ({ deletedAt: null }), { deleted: true }),
};
