(() => {
    const isl = __M.extensionManager.lookup('dynamic-island@island-dynamic-linux').stateObj._island;
    if (!isl?.actor?.mapped)
        throw new Error('ilha não visível');
    return 'ok';
})()
