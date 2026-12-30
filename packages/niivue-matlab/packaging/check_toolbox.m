function check_toolbox(file)
%CHECK_TOOLBOX Install a built .mltbx, open its viewer, and uninstall it.
%
%   check_toolbox("niivue-matlab.mltbx")
%
%   Run it in a MATLAB that does not have the source checkout on its path.

    arguments
        file (1,1) string {mustBeFile}
    end

    if ~isempty(which('niivue.Viewer'))
        error('niivue:alreadyOnPath', ...
            'NiiVue is already on the path (%s), so this would not test the toolbox.', ...
            which('niivue.Viewer'));
    end

    toolbox = matlab.addons.toolbox.installToolbox(file);
    uninstall = onCleanup(@() matlab.addons.toolbox.uninstallToolbox(toolbox));

    v = niivue.Viewer();
    close = onCleanup(@() delete(v));
    v.addVolume(single(rand(16, 16, 16)));
    img = v.snapshot();
    if v.numVolumes ~= 1 || isscalar(unique(img(:)))
        error('niivue:toolboxCheckFailed', 'The installed viewer drew no image.');
    end
    fprintf('Installed %s %s from %s and drew an image.\n', ...
        toolbox.Name, toolbox.Version, file);
    clear close
end
