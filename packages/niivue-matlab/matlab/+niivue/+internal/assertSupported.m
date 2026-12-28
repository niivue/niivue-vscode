function assertSupported()
%ASSERTSUPPORTED Fail early, and in plain language, on unsupported sessions.
%
%   The floor is R2023b, the oldest release the tests pass on. In R2023a, which
%   introduced sendEventToHTMLSource, uihtml loaded no page at all under test.
%   Older releases lack that call, and a viewer would silently drop commands.

    persistent checked
    if ~isempty(checked)
        return
    end

    if ~niivue.internal.hasDisplay()
        error('niivue:noDisplay', ...
            ['NiiVue needs a graphical MATLAB session. This one has no display ' ...
             '(started with -nodisplay, -noFigureWindows or -nojvm).']);
    end

    if isMATLABReleaseOlderThan("R2023b")
        error('niivue:unsupportedRelease', ...
            ['NiiVue for MATLAB requires R2023b or newer; this is %s.\n\n' ...
             'It is the oldest release the viewer is known to work on. Before ' ...
             'R2023a, MATLAB also lacks sendEventToHTMLSource, which the viewer ' ...
             'uses to talk to MATLAB.'], matlabRelease.Release);
    end

    checked = true;
end
