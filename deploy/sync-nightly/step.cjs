module.exports = async function observeStep(step, publish, action) {
    step.startedAt = new Date().toISOString();
    step.status = 'running';
    publish();
    try {
        step.status = await action();
        return step.status;
    } catch (error) {
        step.status = 'failed';
        throw error;
    } finally {
        step.finishedAt = new Date().toISOString();
        publish();
    }
};
