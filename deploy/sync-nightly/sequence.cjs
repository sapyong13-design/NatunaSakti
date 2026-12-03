module.exports = async function sequence(run, actions, publish, onError) {
    for (const [index, row] of run.stages.entries()) {
        if (!actions[index]) row.status = 'skipped';
    }
    for (const [index, row] of run.stages.entries()) {
        const action = actions[index];
        if (!action) continue;
        Object.assign(row, { startedAt: new Date().toISOString(), status: 'running' });
        publish();
        try {
            row.status = await action(row);
        } catch (error) {
            onError(row.key, error);
            row.status = 'failed';
        }
        row.finishedAt = new Date().toISOString();
        publish();
    }
    run.finishedAt = new Date().toISOString();
    publish();
    return run.stages.every(row => row.status === 'ok' || row.status === 'skipped') ? 0 : 1;
};
