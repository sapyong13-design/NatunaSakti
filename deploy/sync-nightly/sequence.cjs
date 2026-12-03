module.exports = async function sequence(run, actions, publish, onError) {
    publish();
    for (const [index, row] of run.stages.entries()) {
        Object.assign(row, { startedAt: new Date().toISOString(), status: 'running' });
        publish();
        try {
            row.status = await actions[index](row);
        } catch (error) {
            onError(row.key, error);
            row.status = 'failed';
        }
        row.finishedAt = new Date().toISOString();
        publish();
    }
    run.finishedAt = new Date().toISOString();
    publish();
    return run.stages.every(row => row.status === 'ok') ? 0 : 1;
};
