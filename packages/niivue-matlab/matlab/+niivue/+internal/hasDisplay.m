function tf = hasDisplay()
%HASDISPLAY True when this session can open figure windows.
%
%   Under -nodisplay and -noFigureWindows the JVM still runs, and under -nojvm
%   ShowFigureWindows stays on, so both are needed.

    tf = usejava('jvm') && logical(feature('ShowFigureWindows'));
end
