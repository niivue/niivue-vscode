classdef Bridge < handle
    %BRIDGE Transport between MATLAB and the NiiVue page. Internal.
    %
    %   Control messages use the uihtml event channel. The Data property is
    %   deliberately unused: it is a single shared slot that flushes only when
    %   MATLAB yields, so back-to-back writes coalesce and all but the last are
    %   lost. Events queue individually and carry a correlation id, which is
    %   what allows call/response - and therefore getters - at all.
    %
    %   Volume bytes go through the filesystem. Each Bridge owns a session
    %   folder holding a copy of the viewer page; MATLAB writes data files
    %   beside it and the page fetches them from MATLAB's own connector at
    %   roughly 70 MB/s. Base64 through a property manages about 1 MB/s.

    properties (SetAccess = private)
        Html            % the uihtml component
        SessionDir      % folder served to the page
        Ready = false
    end

    properties (Access = private)
        NextId = 0
        Pending             % containers.Map: id -> result struct
        Listeners = {}      % {name, function_handle}
        Cleanup
        Browser = "none, the page did not load"
        PageErrors = strings(1, 0)      % reported by the page while it starts
    end

    properties
        %TIMEOUT Seconds to wait for a single call once the viewer is up.
        Timeout = 30

        %STARTUPTIMEOUT Seconds to wait for the page to boot.
        %   Much larger than Timeout: the first component in a session also
        %   pays for a cold browser start.
        StartupTimeout = 180
    end

    methods
        function obj = Bridge(parent)
            obj.Pending = containers.Map('KeyType', 'double', 'ValueType', 'any');
            obj.SessionDir = niivue.internal.stageViewer();
            % Capture the path, not obj: an anonymous function holding obj would
            % dereference an already-deleted handle when the destructor runs.
            sessionDir = obj.SessionDir;
            obj.Cleanup = onCleanup(@() niivue.internal.removeDir(sessionDir));

            page = fullfile(obj.SessionDir, 'index.html');
            obj.Html = uihtml(parent, 'HTMLSource', page);
            obj.Html.HTMLEventReceivedFcn = @(~, e) obj.onEvent(e);

            obj.waitForReady();
            addlistener(obj.Html, 'ObjectBeingDestroyed', @(~, ~) delete(obj));
        end

        function delete(obj)
            obj.Listeners = {};
            if obj.isAlive()
                delete(obj.Html);
            end
        end

        function addListener(obj, name, fcn)
            %ADDLISTENER Register a handler for a viewer event by name.
            obj.Listeners{end+1} = {name, fcn};
        end

        function value = call(obj, method, params)
            %CALL Invoke a viewer method and return its result.
            if nargin < 3
                params = struct();
            end
            obj.NextId = obj.NextId + 1;
            id = obj.NextId;
            msg = struct('id', id, 'method', method, 'params', params);
            sendEventToHTMLSource(obj.Html, 'nvcall', msg);

            t = tic;
            while true
                % Closing the window during drawnow deletes this object.
                if ~isvalid(obj) || ~obj.isAlive()
                    error('niivue:closed', 'The viewer was closed while it was working.');
                end
                if obj.Pending.isKey(id)
                    break
                end
                if toc(t) > obj.Timeout
                    error('niivue:timeout', ...
                        ['The viewer did not answer "%s" within %g s. If the ' ...
                         'window was closed, create a new viewer.'], method, obj.Timeout);
                end
                drawnow          % never drawnow limitrate: it caps flushing at
                pause(0.001)     % 20 Hz and turns a 13 ms round trip into 155 ms
            end
            res = obj.Pending(id);
            obj.Pending.remove(id);

            if ~res.ok
                error('niivue:viewerError', '%s', res.error);
            end
            value = res.value;
        end

        function post(obj, method, params)
            %POST Fire and forget. Still ordered, still delivered.
            if nargin < 3
                params = struct();
            end
            obj.NextId = obj.NextId + 1;
            sendEventToHTMLSource(obj.Html, 'nvcall', ...
                struct('id', obj.NextId, 'method', method, 'params', params));
        end

        function tf = isAlive(obj)
            tf = ~isempty(obj.Html) && isvalid(obj.Html);
        end
    end

    methods (Access = private)
        function waitForReady(obj)
            t = tic;
            while obj.isAlive() && ~obj.Ready && toc(t) < obj.StartupTimeout
                drawnow
                pause(0.001)
            end
            if ~obj.isAlive()
                error('niivue:closed', 'The viewer was closed while it was starting.');
            end
            if ~obj.Ready
                error('niivue:startupTimeout', ...
                    ['The NiiVue page did not start within %g s. This usually ' ...
                     'means the viewer bundle is missing or the embedded browser ' ...
                     'could not create a WebGL context. Run niivue.diagnose for ' ...
                     'details.\nBrowser: %s\nPage errors: %s'], obj.StartupTimeout, ...
                    obj.Browser, strjoin(obj.PageErrors, "; "));
            end
        end

        function onEvent(obj, e)
            d = e.HTMLEventData;
            switch e.HTMLEventName
                case 'nvresult'
                    obj.Pending(d.id) = d;
                case 'nvevent'
                    switch d.name
                        case 'ready'
                            obj.Ready = true;
                            return
                        case 'page'
                            obj.Browser = string(d.payload);
                            return
                        case 'pageError'
                            if ~obj.Ready
                                obj.PageErrors(end+1) = string(d.payload);
                            end
                            return
                    end
                    listeners = obj.Listeners;    % a listener may delete this object
                    for k = 1:numel(listeners)
                        if strcmp(listeners{k}{1}, d.name)
                            listeners{k}{2}(d.payload);
                        end
                    end
            end
        end
    end
end
