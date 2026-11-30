/**
 * Settings forms for NeutArr
 * This file handles generating HTML forms for each app's settings
 */

const SettingsForms = {
    escapeHtml: function(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    },

    generateInstanceIdentity: function(index, name) {
        const instanceNumber = index + 1;
        const displayName = String(name ?? '').trim() || 'Unnamed instance';

        return `
            <div class="instance-identity">
                <span class="instance-number" aria-label="Instance ${instanceNumber}">${String(instanceNumber).padStart(2, '0')}</span>
                <span class="instance-name-label">Instance name</span>
                <h4 data-instance-name>${SettingsForms.escapeHtml(displayName)}</h4>
            </div>
        `;
    },

    bindInstanceNameHeading: function(instanceItem) {
        if (instanceItem.dataset.nameHeadingBound === 'true') return;

        const nameInput = instanceItem.querySelector('input[name="name"]');
        const nameHeading = instanceItem.querySelector('[data-instance-name]');
        if (!nameInput || !nameHeading) return;

        const updateHeading = () => {
            nameHeading.textContent = nameInput.value.trim() || 'Unnamed instance';
        };

        nameInput.addEventListener('input', updateHeading);
        instanceItem.dataset.nameHeadingBound = 'true';
        updateHeading();
    },

    validateInstanceNames: function(container) {
        const instanceItems = Array.from(container.querySelectorAll('.instance-item, .instance-panel'));
        let firstInvalidInput = null;

        instanceItems.forEach((instanceItem, index) => {
            const nameInput = instanceItem.querySelector('input[name="name"]');
            if (!nameInput) return;

            nameInput.setCustomValidity('');
            const normalizedName = nameInput.value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
            if (normalizedName !== 'default') return;

            const apiUrl = instanceItem.querySelector('input[name="api_url"]')?.value?.trim() || '';
            const apiKey = instanceItem.querySelector('input[name="api_key"]')?.value?.trim() || '';
            const enabled = instanceItem.querySelector('input[name="enabled"]')?.checked === true;
            const isEmptyDisabledPlaceholder = index === 0 && !enabled && !apiUrl && !apiKey;

            if (!isEmptyDisabledPlaceholder) {
                nameInput.setCustomValidity(
                    '“Default” is reserved for the disabled placeholder. Choose a descriptive instance name.'
                );
                firstInvalidInput ||= nameInput;
            }
        });

        if (firstInvalidInput) {
            firstInvalidInput.reportValidity();
            firstInvalidInput.focus();
            return false;
        }

        return true;
    },

    formatLocalBypassCidrs: function(value) {
        if (Array.isArray(value)) {
            return value.join('\n');
        }
        if (typeof value === 'string') {
            return value.replace(/\s*,\s*/g, '\n').trim();
        }
        return [
            '127.0.0.0/8',
            '::1/128',
            '10.0.0.0/8',
            '172.16.0.0/12',
            '192.168.0.0/16',
            'fc00::/7'
        ].join('\n');
    },

    generateSearchIntervalFields: function(appType, settings) {
        return ['missing', 'upgrade'].map(operation => {
            const label = operation === 'missing' ? 'Missing' : 'Upgrade';
            const key = `${operation}_search_interval`;
            return `
                <div class="setting-item">
                    <label for="${appType}_${key}">${label} Search Interval:</label>
                    <input type="number" id="${appType}_${key}" name="${key}" min="60" step="1" value="${SettingsForms.escapeHtml(settings[key] ?? '')}" placeholder="${SettingsForms.escapeHtml(settings.sleep_duration ?? 900)}">
                    <p class="setting-help">Seconds between ${operation} searches for all ${appType === 'sonarr' ? 'Sonarr' : 'Radarr'} instances. Leave blank to use Sleep Duration; the search count still controls whether searches are enabled.</p>
                </div>
            `;
        }).join('');
    },

    setupSearchIntervalInputs: function(container, appType) {
        const sleepInput = container.querySelector(`#${appType}_sleep_duration`);
        const inputs = ['missing', 'upgrade'].map(operation =>
            container.querySelector(`#${appType}_${operation}_search_interval`)
        ).filter(Boolean);
        const updatePlaceholders = () => {
            inputs.forEach(input => { input.placeholder = sleepInput?.value || '900'; });
        };
        sleepInput?.addEventListener('input', updatePlaceholders);
        inputs.forEach(input => input.addEventListener('input', () => input.setCustomValidity('')));
        updatePlaceholders();
    },

    readSearchInterval: function(input, label, reportInvalid = true) {
        if (!input) return null;
        const rawValue = input.value.trim();
        const value = rawValue === '' ? null : Number(rawValue);
        const invalid = input.validity?.badInput || (rawValue !== '' && (
            !/^\d+$/.test(rawValue) || !Number.isSafeInteger(value) || value < 60
        ));
        const message = `${label} Search Interval must be a whole number of at least 60 seconds, or blank to use Sleep Duration.`;
        input.setCustomValidity(invalid ? message : '');
        if (invalid) {
            if (reportInvalid) {
                input.reportValidity();
                input.focus();
            }
            throw new Error(message);
        }
        return value;
    },

    // Generate Sonarr settings form
    generateSonarrForm: function(container, settings = {}) {
        // Add data-app-type attribute to container
        container.setAttribute('data-app-type', 'sonarr');
        
        // Make sure the instances array exists
        if (!settings.instances || !Array.isArray(settings.instances) || settings.instances.length === 0) {
            settings.instances = [{
                name: "Default",
                api_url: settings.api_url || "", // Legacy support
                api_key: settings.api_key || "", // Legacy support
                enabled: false
            }];
        }

        // Create a container for instances
        let instancesHtml = `
            <div class="settings-group">
                <h3>Sonarr Instances</h3>
                <div class="instances-container">
        `;

        // Generate form elements for each instance
        settings.instances.forEach((instance, index) => {
            instancesHtml += `
                <div class="instance-item" data-instance-id="${index}">
                    <div class="instance-header">
                        ${SettingsForms.generateInstanceIdentity(index, instance.name)}
                        <div class="instance-actions">
                            ${index > 0 ? '<button type="button" class="remove-instance-btn">Remove</button>' : ''}
                            <button type="button" class="test-connection-btn" data-instance="${index}" style="margin-left: 10px;">
                                <i class="fas fa-plug"></i> Test Connection
                            </button>
                        </div>
                    </div>
                    <div class="instance-content">
                        <div class="setting-item">
                            <label for="sonarr-name-${index}"><span class="info-icon" title="A friendly label to identify this instance in the UI"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Name:</label>
                            <input type="text" id="sonarr-name-${index}" name="name" value="${SettingsForms.escapeHtml(instance.name || '')}" placeholder="Friendly name for this Sonarr instance">
                            <p class="setting-help">Friendly name for this Sonarr instance. “Default” is reserved for the disabled placeholder.</p>
                        </div>
                        <div class="setting-item">
                            <label for="sonarr-url-${index}"><span class="info-icon" title="The base URL of your Sonarr instance, e.g. http://sonarr:8989"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;URL:</label>
                            <input type="text" id="sonarr-url-${index}" name="api_url" value="${SettingsForms.escapeHtml(instance.api_url || '')}" placeholder="Base URL for Sonarr (e.g., http://localhost:8989)">
                            <p class="setting-help">Base URL for Sonarr (e.g., http://localhost:8989)</p>
                        </div>
                        <div class="setting-item">
                            <label for="sonarr-key-${index}"><span class="info-icon" title="Found in your *arr app under Settings > General > API Key"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;API Key:</label>
                            <input type="text" id="sonarr-key-${index}" name="api_key" value="${SettingsForms.escapeHtml(instance.api_key || '')}" placeholder="API key for Sonarr">
                            <p class="setting-help">API key for Sonarr</p>
                        </div>
                        <div class="setting-item">
                            <label for="sonarr-enabled-${index}"><span class="info-icon" title="Toggle this instance on or off without removing it"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Enabled:</label>
                            <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                                <input type="checkbox" id="sonarr-enabled-${index}" name="enabled" ${instance.enabled === true ? 'checked' : ''}>
                                <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                            </label>
                        </div>
                    </div>
                </div>
            `;
        });

        instancesHtml += `
                </div> <!-- instances-container -->
                <div class="button-container" style="text-align: center; margin-top: 15px;">
                    <button type="button" class="add-instance-btn add-sonarr-instance-btn">
                        <i class="fas fa-plus"></i> Add Sonarr Instance (${settings.instances.length}/9)
                    </button>
                </div>
            </div> <!-- settings-group -->
        `;

        // Search Settings
        let searchSettingsHtml = `
            <div class="settings-group">
                <h3>Search Settings</h3>
                <div class="setting-item">
                    <label for="sonarr-hunt-missing-mode"><span class="info-icon" title="Search by individual episodes, season packs, or full shows"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Missing Search Mode:</label>
                    <select id="sonarr-hunt-missing-mode" name="hunt_missing_mode">
                        <option value="episodes" ${settings.hunt_missing_mode === 'episodes' ? 'selected' : ''}>Episodes</option>
                        <option value="seasons_packs" ${settings.hunt_missing_mode === 'seasons_packs' ? 'selected' : ''}>Season Packs</option>
                        <option value="shows" ${settings.hunt_missing_mode === 'shows' ? 'selected' : ''}>Shows</option>
                    </select>
                    <p class="setting-help">How to search for missing Sonarr content (Season Packs recommended for torrent users)</p>
                </div>
                <div class="setting-item">
                    <label for="sonarr-upgrade-mode"><span class="info-icon" title="Search for quality upgrades by episodes or season packs"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Upgrade Mode:</label>
                    <select id="sonarr-upgrade-mode" name="upgrade_mode">
                        <option value="episodes" ${settings.upgrade_mode === 'episodes' || !settings.upgrade_mode ? 'selected' : ''}>Episodes</option>
                        <option value="seasons_packs" ${settings.upgrade_mode === 'seasons_packs' ? 'selected' : ''}>Season Packs</option>
                    </select>
                    <p class="setting-help">How to search for Sonarr upgrades (Seasons/Shows modes upgrade entire seasons or shows at once)</p>
                </div>
                <div class="setting-item">
                    <label for="sonarr-hunt-missing-items"><span class="info-icon" title="Number of missing items to search per cycle (0 = disabled)"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Missing Search:</label>
                    <input type="number" id="sonarr-hunt-missing-items" name="hunt_missing_items" min="0" value="${settings.hunt_missing_items !== undefined ? settings.hunt_missing_items : 1}">
                    <p class="setting-help">Number of missing items to search per cycle (0 to disable)</p>
                </div>
                <div class="setting-item">
                    <label for="sonarr-hunt-upgrade-items"><span class="info-icon" title="Number of items to search for quality upgrades per cycle (0 = disabled)"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Upgrade Search:</label>
                    <input type="number" id="sonarr-hunt-upgrade-items" name="hunt_upgrade_items" min="0" value="${settings.hunt_upgrade_items !== undefined ? settings.hunt_upgrade_items : 0}">
                    <p class="setting-help">Number of episodes to upgrade per cycle (0 to disable)</p>
                </div>
                <div class="setting-item">
                    <label for="sonarr_sleep_duration"><span class="info-icon" title="Seconds to wait between search cycles"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Sleep Duration:</label>
                    <input type="number" id="sonarr_sleep_duration" name="sleep_duration" min="60" value="${settings.sleep_duration !== undefined ? settings.sleep_duration : 900}">
                    <p class="setting-help">Default interval in seconds for blank search intervals and Swaparr checks</p>
                </div>
                ${SettingsForms.generateSearchIntervalFields('sonarr', settings)}
                <div class="setting-item">
                    <label for="sonarr_hourly_cap"><span class="info-icon" title="Max API requests per hour to avoid rate limiting"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;API Cap - Hourly:</label>
                    <input type="number" id="sonarr_hourly_cap" name="hourly_cap" min="1" max="500" value="${settings.hourly_cap !== undefined ? settings.hourly_cap : 20}">
                    <p class="setting-help">Maximum API requests per hour (helps prevent rate limiting)</p>
                    <p class="setting-help" style="color: #cc0000; font-weight: bold;">Setting this too high will risk your accounts being banned! You have been warned!</p>
                </div>
            </div>
            
            <div class="settings-group">
                <h3>Additional Options</h3>
                <div class="setting-item">
                    <label for="sonarr_monitored_only"><span class="info-icon" title="Only process items marked as monitored in Sonarr"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Monitored Only:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="sonarr_monitored_only" name="monitored_only" ${settings.monitored_only !== false ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Only search for monitored items</p>
                </div>
                <div class="setting-item">
                    <label for="sonarr_skip_future_episodes"><span class="info-icon" title="Skip episodes with future air dates"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Skip Future Episodes:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="sonarr_skip_future_episodes" name="skip_future_episodes" ${settings.skip_future_episodes !== false ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Skip searching for episodes with future air dates</p>
                </div>
            </div>
        `;

        // Set the content
        container.innerHTML = instancesHtml + searchSettingsHtml;

        // Setup instance management (add/remove/test)
        SettingsForms.setupInstanceManagement(container, 'sonarr', settings.instances.length);
        SettingsForms.setupSearchIntervalInputs(container, 'sonarr');
    },
    
    // Generate Radarr settings form
    generateRadarrForm: function(container, settings = {}) {
        // Add data-app-type attribute to container
        container.setAttribute('data-app-type', 'radarr');
        
        // Make sure the instances array exists
        if (!settings.instances || !Array.isArray(settings.instances) || settings.instances.length === 0) {
            settings.instances = [{
                name: "Default",
                api_url: settings.api_url || "",
                api_key: settings.api_key || "",
                enabled: false
            }];
        }
        
        const configuredReleaseTypes = Array.isArray(settings.release_types)
            ? settings.release_types
            : [settings.release_type || 'physical'];
        const selectedReleaseTypes = new Set(
            configuredReleaseTypes.filter(type => ['digital', 'physical', 'cinema'].includes(type))
        );
        if (selectedReleaseTypes.size === 0) selectedReleaseTypes.add('physical');

        // Create a container for instances with a scrollable area for many instances
        let instancesHtml = `
            <div class="settings-group">
                <h3>Radarr Instances</h3>
                <div class="instances-container">
        `;
        
        // Generate form elements for each instance
        settings.instances.forEach((instance, index) => {
            instancesHtml += `
                <div class="instance-item" data-instance-id="${index}">
                    <div class="instance-header">
                        ${SettingsForms.generateInstanceIdentity(index, instance.name)}
                        <div class="instance-actions">
                            ${index > 0 ? '<button type="button" class="remove-instance-btn">Remove</button>' : ''}
                            <button type="button" class="test-connection-btn" data-instance="${index}" style="margin-left: 10px;">
                                <i class="fas fa-plug"></i> Test Connection
                            </button>
                        </div>
                    </div>
                    <div class="instance-content">
                        <div class="setting-item">
                            <label for="radarr-name-${index}"><span class="info-icon" title="A friendly label to identify this instance in the UI"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Name:</label>
                            <input type="text" id="radarr-name-${index}" name="name" value="${SettingsForms.escapeHtml(instance.name || '')}" placeholder="Friendly name for this Radarr instance">
                            <p class="setting-help">Friendly name for this Radarr instance. “Default” is reserved for the disabled placeholder.</p>
                        </div>
                        <div class="setting-item">
                            <label for="radarr-url-${index}"><span class="info-icon" title="The base URL of your Radarr instance, e.g. http://radarr:7878"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;URL:</label>
                            <input type="text" id="radarr-url-${index}" name="api_url" value="${SettingsForms.escapeHtml(instance.api_url || '')}" placeholder="Base URL for Radarr (e.g., http://localhost:7878)">
                            <p class="setting-help">Base URL for Radarr (e.g., http://localhost:7878)</p>
                        </div>
                        <div class="setting-item">
                            <label for="radarr-key-${index}"><span class="info-icon" title="Found in your *arr app under Settings > General > API Key"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;API Key:</label>
                            <input type="text" id="radarr-key-${index}" name="api_key" value="${SettingsForms.escapeHtml(instance.api_key || '')}" placeholder="API key for Radarr">
                            <p class="setting-help">API key for Radarr</p>
                        </div>
                        <div class="setting-item">
                            <label for="radarr-enabled-${index}"><span class="info-icon" title="Toggle this instance on or off without removing it"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Enabled:</label>
                            <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                                <input type="checkbox" id="radarr-enabled-${index}" name="enabled" ${instance.enabled === true ? 'checked' : ''}>
                                <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                            </label>
                        </div>
                    </div>
                </div>
            `;
        });
        
        // Add a button to add new instances (limit to 9 total)
        instancesHtml += `
                </div> <!-- instances-container -->
                <div class="button-container" style="text-align: center; margin-top: 15px;">
                    <button type="button" class="add-instance-btn add-radarr-instance-btn">
                        <i class="fas fa-plus"></i> Add Radarr Instance (${settings.instances.length}/9)
                    </button>
                </div>
            </div> <!-- settings-group -->
        `;
        
        // Continue with the rest of the settings form
        container.innerHTML = `
            ${instancesHtml}
            
            <div class="settings-group">
                <h3>Search Settings</h3>
                <div class="setting-item">
                    <label for="radarr_hunt_missing_movies"><span class="info-icon" title="Number of missing movies to search per cycle (0 = disabled)"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Missing Search:</label>
                    <input type="number" id="radarr_hunt_missing_movies" name="hunt_missing_movies" min="0" value="${settings.hunt_missing_movies !== undefined ? (settings.hunt_missing_movies === 0 ? 0 : settings.hunt_missing_movies) : 1}">
                    <p class="setting-help">Number of missing movies to search per cycle (0 to disable)</p>
                </div>
                <div class="setting-item">
                    <label for="radarr_hunt_upgrade_movies"><span class="info-icon" title="Number of movies to search for quality upgrades per cycle (0 = disabled)"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Upgrade Search:</label>
                    <input type="number" id="radarr_hunt_upgrade_movies" name="hunt_upgrade_movies" min="0" value="${settings.hunt_upgrade_movies !== undefined ? (settings.hunt_upgrade_movies === 0 ? 0 : settings.hunt_upgrade_movies) : 0}">
                    <p class="setting-help">Number of movies to search for quality upgrades per cycle (0 to disable)</p>
                </div>
                <div class="setting-item">
                    <label for="radarr_sleep_duration"><span class="info-icon" title="Seconds to wait between search cycles"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Sleep Duration:</label>
                    <input type="number" id="radarr_sleep_duration" name="sleep_duration" min="60" value="${settings.sleep_duration !== undefined ? settings.sleep_duration : 900}">
                    <p class="setting-help">Default interval in seconds for blank search intervals and Swaparr checks</p>
                </div>
                ${SettingsForms.generateSearchIntervalFields('radarr', settings)}
                <div class="setting-item">
                    <label for="radarr_hourly_cap"><span class="info-icon" title="Max API requests per hour to avoid rate limiting"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;API Cap - Hourly:</label>
                    <input type="number" id="radarr_hourly_cap" name="hourly_cap" min="1" max="500" value="${settings.hourly_cap !== undefined ? settings.hourly_cap : 20}">
                    <p class="setting-help">Maximum API requests per hour (helps prevent rate limiting)</p>
                    <p class="setting-help" style="color: #cc0000; font-weight: bold;">Setting this too high will risk your accounts being banned! You have been warned!</p>
                </div>
            </div>
            
            <div class="settings-group">
                <h3>Additional Options</h3>
                <div class="setting-item">
                    <label for="radarr_monitored_only"><span class="info-icon" title="Only process movies marked as monitored in Radarr"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Monitored Only:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="radarr_monitored_only" ${settings.monitored_only !== false ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Only search for monitored items</p>
                </div>
                <div class="setting-item">
                    <label for="radarr_skip_future_releases"><span class="info-icon" title="Skip movies with future release dates"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Skip Future Releases:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="radarr_skip_future_releases" ${settings.skip_future_releases !== false ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Skip searching for movies with future release dates</p>
                </div>
                <div class="setting-item" id="future_release_type_container" style="${settings.skip_future_releases !== false ? '' : 'display: none;'}">
                    <label><span class="info-icon" title="Which release date types determine future status"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Release Types for Future Status:</label>
                    <div class="checkbox-group" id="radarr_release_types">
                        <label><input type="checkbox" name="radarr_release_types" value="digital" ${selectedReleaseTypes.has('digital') ? 'checked' : ''}> Digital Release</label>
                        <label><input type="checkbox" name="radarr_release_types" value="physical" ${selectedReleaseTypes.has('physical') ? 'checked' : ''}> Physical Release</label>
                        <label><input type="checkbox" name="radarr_release_types" value="cinema" ${selectedReleaseTypes.has('cinema') ? 'checked' : ''}> Cinema Release</label>
                    </div>
                    <p class="setting-help">Select one or more release date types. A movie is eligible once any selected release date has passed.</p>
                </div>
                <div class="setting-item">
                    <label for="radarr_respect_minimum_availability"><span class="info-icon" title="Skip movies that Radarr reports as not yet available under their own Minimum Availability setting (Announced / In Cinemas / Released) and the Radarr availability delay"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Respect Minimum Availability:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="radarr_respect_minimum_availability" ${settings.respect_minimum_availability !== false ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Search only when Radarr marks a movie available under its Minimum Availability setting. If Skip Future Releases is also enabled, a selected release date must have passed too.</p>
                </div>
            </div>
        `;
        
        // Add event listeners for the instance management
        SettingsForms.setupInstanceManagement(container, 'radarr', settings.instances.length);
        SettingsForms.setupSearchIntervalInputs(container, 'radarr');
        
        // Set up event listeners for the skip_future_releases checkbox
        const skipFutureCheckbox = container.querySelector('#radarr_skip_future_releases');
        const releaseTypeContainer = container.querySelector('#future_release_type_container');
        
        if (skipFutureCheckbox) {
            skipFutureCheckbox.addEventListener('change', function() {
                if (this.checked) {
                    releaseTypeContainer.style.display = '';
                } else {
                    releaseTypeContainer.style.display = 'none';
                }
            });
        }
    },
    
    // Generate Lidarr settings form
    generateLidarrForm: function(container, settings = {}) {
        // Add data-app-type attribute to container
        container.setAttribute('data-app-type', 'lidarr');
        
        // Make sure the instances array exists
        if (!settings.instances || !Array.isArray(settings.instances) || settings.instances.length === 0) {
            settings.instances = [{
                name: "Default",
                api_url: settings.api_url || "", // Legacy support
                api_key: settings.api_key || "", // Legacy support
                enabled: false
            }];
        }
        
        // Create a container for instances
        let instancesHtml = `
            <div class="settings-group">
                <h3>Lidarr Instances</h3>
                <div class="instances-container">
        `;
        
        // Generate form elements for each instance
        settings.instances.forEach((instance, index) => {
            instancesHtml += `
                <div class="instance-item" data-instance-id="${index}">
                    <div class="instance-header">
                        ${SettingsForms.generateInstanceIdentity(index, instance.name)}
                        <div class="instance-actions">
                            ${index > 0 ? '<button type="button" class="remove-instance-btn">Remove</button>' : ''}
                            <button type="button" class="test-connection-btn" data-instance="${index}" style="margin-left: 10px;">
                                <i class="fas fa-plug"></i> Test Connection
                            </button>
                        </div>
                    </div>
                    <div class="instance-content">
                        <div class="setting-item">
                            <label for="lidarr-name-${index}"><span class="info-icon" title="A friendly label to identify this instance in the UI"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Name:</label>
                            <input type="text" id="lidarr-name-${index}" name="name" value="${SettingsForms.escapeHtml(instance.name || '')}" placeholder="Friendly name for this Lidarr instance">
                            <p class="setting-help">Friendly name for this Lidarr instance. “Default” is reserved for the disabled placeholder.</p>
                        </div>
                        <div class="setting-item">
                            <label for="lidarr-url-${index}"><span class="info-icon" title="The base URL of your Lidarr instance, e.g. http://lidarr:8686"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;URL:</label>
                            <input type="text" id="lidarr-url-${index}" name="api_url" value="${SettingsForms.escapeHtml(instance.api_url || '')}" placeholder="Base URL for Lidarr (e.g., http://localhost:8686)">
                            <p class="setting-help">Base URL for Lidarr (e.g., http://localhost:8686)</p>
                        </div>
                        <div class="setting-item">
                            <label for="lidarr-key-${index}"><span class="info-icon" title="Found in your *arr app under Settings > General > API Key"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;API Key:</label>
                            <input type="text" id="lidarr-key-${index}" name="api_key" value="${SettingsForms.escapeHtml(instance.api_key || '')}" placeholder="API key for Lidarr">
                            <p class="setting-help">API key for Lidarr</p>
                        </div>
                        <div class="setting-item">
                            <label for="lidarr-enabled-${index}"><span class="info-icon" title="Toggle this instance on or off without removing it"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Enabled:</label>
                            <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                                <input type="checkbox" id="lidarr-enabled-${index}" name="enabled" ${instance.enabled === true ? 'checked' : ''}>
                                <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                            </label>
                        </div>
                    </div>
                </div>
            `;
        });

        instancesHtml += `
                </div> <!-- instances-container -->
                <div class="button-container" style="text-align: center; margin-top: 15px;">
                    <button type="button" class="add-instance-btn add-lidarr-instance-btn">
                        <i class="fas fa-plus"></i> Add Lidarr Instance (${settings.instances.length}/9)
                    </button>
                </div>
            </div> <!-- settings-group -->
        `;
        
        // Continue with the rest of the settings form
        container.innerHTML = `
            ${instancesHtml}
            
            <div class="settings-group">
                <h3>Search Settings</h3>
                <div class="setting-item">
                    <label for="lidarr_hunt_missing_mode"><span class="info-icon" title="Search strategy for finding missing albums"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Missing Search Mode:</label>
                    <select id="lidarr_hunt_missing_mode" name="hunt_missing_mode">
                        <option value="artist" ${settings.hunt_missing_mode === 'artist' ? 'selected' : ''}>Artist</option>
                        <option value="album" ${settings.hunt_missing_mode === 'album' ? 'selected' : ''}>Album</option>
                    </select>
                    <p class="setting-help">Whether to search by artist (all missing albums for artist) or individual albums</p>
                </div>
                <div class="setting-item">
                    <label for="lidarr_hunt_missing_items"><span class="info-icon" title="Number of missing albums to search per cycle (0 = disabled)"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Missing Search:</label>
                    <input type="number" id="lidarr_hunt_missing_items" name="hunt_missing_items" min="0" value="${settings.hunt_missing_items !== undefined ? settings.hunt_missing_items : 1}">
                    <p class="setting-help">Number of artists with missing albums to search per cycle (0 to disable)</p>
                </div>
                
                <div class="setting-item">
                    <label for="lidarr_hunt_upgrade_items"><span class="info-icon" title="Number of albums to search for quality upgrades per cycle (0 = disabled)"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Upgrade Search:</label>
                    <input type="number" id="lidarr_hunt_upgrade_items" name="hunt_upgrade_items" min="0" value="${settings.hunt_upgrade_items !== undefined ? settings.hunt_upgrade_items : 0}">
                    <p class="setting-help">Number of albums to search for quality upgrades per cycle (0 to disable)</p>
                </div>
                <div class="setting-item">
                    <label for="lidarr_sleep_duration"><span class="info-icon" title="Seconds to wait between search cycles"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Sleep Duration:</label>
                    <input type="number" id="lidarr_sleep_duration" name="sleep_duration" min="60" value="${settings.sleep_duration !== undefined ? settings.sleep_duration : 900}">
                    <p class="setting-help">Time in seconds between processing cycles</p>
                </div>
                <div class="setting-item">
                    <label for="lidarr_hourly_cap"><span class="info-icon" title="Max API requests per hour to avoid rate limiting"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;API Cap - Hourly:</label>
                    <input type="number" id="lidarr_hourly_cap" name="hourly_cap" min="1" max="500" value="${settings.hourly_cap !== undefined ? settings.hourly_cap : 20}">
                    <p class="setting-help">Maximum API requests per hour (helps prevent rate limiting)</p>
                    <p class="setting-help" style="color: #cc0000; font-weight: bold;">Setting this too high will risk your accounts being banned! You have been warned!</p>
                </div>
            </div>
            
            <div class="settings-group">
                <h3>Additional Options</h3>
                <div class="setting-item">
                    <label for="lidarr_monitored_only"><span class="info-icon" title="Only process albums marked as monitored in Lidarr"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Monitored Only:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="lidarr_monitored_only" ${settings.monitored_only !== false ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Only search for monitored items</p>
                </div>
                <div class="setting-item">
                    <label for="lidarr_skip_future_releases"><span class="info-icon" title="Skip albums with future release dates"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Skip Future Releases:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="lidarr_skip_future_releases" ${settings.skip_future_releases !== false ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Skip searching for albums with future release dates</p>
                </div>
            </div>
        `;

        // Add event listeners for the instance management
        SettingsForms.setupInstanceManagement(container, 'lidarr', settings.instances.length);
    },
    
    // Generate Readarr settings form
    generateReadarrForm: function(container, settings = {}) {
        // Add data-app-type attribute to container
        container.setAttribute('data-app-type', 'readarr');
        
        // Make sure the instances array exists
        if (!settings.instances || !Array.isArray(settings.instances) || settings.instances.length === 0) {
            settings.instances = [{
                name: "Default",
                api_url: settings.api_url || "", // Legacy support
                api_key: settings.api_key || "", // Legacy support
                enabled: false
            }];
        }
        
        // Create a container for instances
        let instancesHtml = `
            <div class="settings-group">
                <h3>Readarr Instances</h3>
                <div class="instances-container">
        `;
        
        // Generate form elements for each instance
        settings.instances.forEach((instance, index) => {
            instancesHtml += `
                <div class="instance-item" data-instance-id="${index}">
                    <div class="instance-header">
                        ${SettingsForms.generateInstanceIdentity(index, instance.name)}
                        <div class="instance-actions">
                            ${index > 0 ? '<button type="button" class="remove-instance-btn">Remove</button>' : ''}
                            <button type="button" class="test-connection-btn" data-instance="${index}" style="margin-left: 10px;">
                                <i class="fas fa-plug"></i> Test Connection
                            </button>
                        </div>
                    </div>
                    <div class="instance-content">
                        <div class="setting-item">
                            <label for="readarr-name-${index}"><span class="info-icon" title="A friendly label to identify this instance in the UI"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Name:</label>
                            <input type="text" id="readarr-name-${index}" name="name" value="${SettingsForms.escapeHtml(instance.name || '')}" placeholder="Friendly name for this Readarr instance">
                            <p class="setting-help">Friendly name for this Readarr instance. “Default” is reserved for the disabled placeholder.</p>
                        </div>
                        <div class="setting-item">
                            <label for="readarr-url-${index}"><span class="info-icon" title="The base URL of your Readarr instance, e.g. http://readarr:8787"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;URL:</label>
                            <input type="text" id="readarr-url-${index}" name="api_url" value="${SettingsForms.escapeHtml(instance.api_url || '')}" placeholder="Base URL for Readarr (e.g., http://localhost:8787)">
                            <p class="setting-help">Base URL for Readarr (e.g., http://localhost:8787)</p>
                        </div>
                        <div class="setting-item">
                            <label for="readarr-key-${index}"><span class="info-icon" title="Found in your *arr app under Settings > General > API Key"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;API Key:</label>
                            <input type="text" id="readarr-key-${index}" name="api_key" value="${SettingsForms.escapeHtml(instance.api_key || '')}" placeholder="API key for Readarr">
                            <p class="setting-help">API key for Readarr</p>
                        </div>
                        <div class="setting-item">
                            <label for="readarr-enabled-${index}"><span class="info-icon" title="Toggle this instance on or off without removing it"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Enabled:</label>
                            <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                                <input type="checkbox" id="readarr-enabled-${index}" name="enabled" ${instance.enabled === true ? 'checked' : ''}>
                                <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                            </label>
                        </div>
                    </div>
                </div>
            `;
        });

        instancesHtml += `
                </div> <!-- instances-container -->
                <div class="button-container" style="text-align: center; margin-top: 15px;">
                    <button type="button" class="add-instance-btn add-readarr-instance-btn">
                        <i class="fas fa-plus"></i> Add Readarr Instance (${settings.instances.length}/9)
                    </button>
                </div>
            </div> <!-- settings-group -->
        `;
        
        // Continue with the rest of the settings form
        container.innerHTML = `
            ${instancesHtml}
            
            <div class="settings-group">
                <h3>Search Settings</h3>
                <div class="setting-item">
                    <label for="readarr_hunt_missing_books"><span class="info-icon" title="Number of missing books to search per cycle (0 = disabled)"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Missing Search:</label>
                    <input type="number" id="readarr_hunt_missing_books" name="hunt_missing_books" min="0" value="${settings.hunt_missing_books !== undefined ? settings.hunt_missing_books : 1}">
                    <p class="setting-help">Number of missing books to search per cycle (0 to disable)</p>
                </div>
                <div class="setting-item">
                    <label for="readarr_hunt_upgrade_books"><span class="info-icon" title="Number of books to search for quality upgrades per cycle (0 = disabled)"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Upgrade Search:</label>
                    <input type="number" id="readarr_hunt_upgrade_books" name="hunt_upgrade_books" min="0" value="${settings.hunt_upgrade_books !== undefined ? settings.hunt_upgrade_books : 0}">
                    <p class="setting-help">Number of books to search for quality upgrades per cycle (0 to disable)</p>
                </div>
                <div class="setting-item">
                    <label for="readarr_sleep_duration"><span class="info-icon" title="Seconds to wait between search cycles"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Sleep Duration:</label>
                    <input type="number" id="readarr_sleep_duration" name="sleep_duration" min="60" value="${settings.sleep_duration !== undefined ? settings.sleep_duration : 900}">
                    <p class="setting-help">Time in seconds between processing cycles</p>
                </div>
                <div class="setting-item">
                    <label for="readarr_hourly_cap"><span class="info-icon" title="Max API requests per hour to avoid rate limiting"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;API Cap - Hourly:</label>
                    <input type="number" id="readarr_hourly_cap" name="hourly_cap" min="1" max="500" value="${settings.hourly_cap !== undefined ? settings.hourly_cap : 20}">
                    <p class="setting-help">Maximum API requests per hour (helps prevent rate limiting)</p>
                    <p class="setting-help" style="color: #cc0000; font-weight: bold;">Setting this too high will risk your accounts being banned! You have been warned!</p>
                </div>
            </div>
            
            <div class="settings-group">
                <h3>Additional Options</h3>
                <div class="setting-item">
                    <label for="readarr_monitored_only"><span class="info-icon" title="Only process books marked as monitored in Readarr"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Monitored Only:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="readarr_monitored_only" ${settings.monitored_only !== false ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Only search for monitored items</p>
                </div>
                <div class="setting-item">
                    <label for="readarr_skip_future_releases"><span class="info-icon" title="Skip books with future release dates"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Skip Future Releases:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="readarr_skip_future_releases" ${settings.skip_future_releases !== false ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Skip searching for books with future release dates</p>
                </div>
            </div>
        `;

        // Add event listeners for the instance management
        SettingsForms.setupInstanceManagement(container, 'readarr', settings.instances.length);
    },
    
    // Generate Whisparr settings form
    generateWhisparrForm: function(container, settings = {}) {
        // Add data-app-type attribute to container
        container.setAttribute('data-app-type', 'whisparr');
        
        // Make sure the instances array exists
        if (!settings.instances || !Array.isArray(settings.instances) || settings.instances.length === 0) {
            settings.instances = [{
                name: "Default",
                api_url: "",
                api_key: "",
                enabled: false
            }];
        }

        // Create a container for instances
        let instancesHtml = `
            <div class="settings-group">
                <h3>Whisparr V2 Instances</h3>
                <div class="instances-container">
        `;

        // Generate form elements for each instance
        settings.instances.forEach((instance, index) => {
            instancesHtml += `
                <div class="instance-item" data-instance-id="${index}">
                    <div class="instance-header">
                        ${SettingsForms.generateInstanceIdentity(index, instance.name)}
                        <div class="instance-actions">
                            ${index > 0 ? '<button type="button" class="remove-instance-btn">Remove</button>' : ''}
                            <button type="button" class="test-connection-btn" data-instance="${index}" style="margin-left: 10px;">
                                <i class="fas fa-plug"></i> Test Connection
                            </button>
                        </div>
                    </div>
                    <div class="instance-content">
                        <div class="setting-item">
                            <label for="whisparr-name-${index}"><span class="info-icon" title="A friendly label to identify this instance in the UI"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Name:</label>
                            <input type="text" id="whisparr-name-${index}" name="name" value="${SettingsForms.escapeHtml(instance.name || '')}" placeholder="Friendly name for this Whisparr V2 instance">
                            <p class="setting-help">Friendly name for this Whisparr V2 instance. “Default” is reserved for the disabled placeholder.</p>
                        </div>
                        <div class="setting-item">
                            <label for="whisparr-url-${index}"><span class="info-icon" title="The base URL of your Whisparr instance, e.g. http://whisparr:6969"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;URL:</label>
                            <input type="text" id="whisparr-url-${index}" name="api_url" value="${SettingsForms.escapeHtml(instance.api_url || '')}" placeholder="Base URL for Whisparr V2 (e.g., http://localhost:6969)">
                            <p class="setting-help">Base URL for Whisparr V2 (e.g., http://localhost:6969)</p>
                        </div>
                        <div class="setting-item">
                            <label for="whisparr-key-${index}"><span class="info-icon" title="Found in your *arr app under Settings > General > API Key"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;API Key:</label>
                            <input type="text" id="whisparr-key-${index}" name="api_key" value="${SettingsForms.escapeHtml(instance.api_key || '')}" placeholder="API key for Whisparr V2">
                            <p class="setting-help">API key for Whisparr V2</p>
                        </div>
                        <div class="setting-item">
                            <label for="whisparr-enabled-${index}"><span class="info-icon" title="Toggle this instance on or off without removing it"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Enabled:</label>
                            <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                                <input type="checkbox" id="whisparr-enabled-${index}" name="enabled" ${instance.enabled === true ? 'checked' : ''}>
                                <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                            </label>
                        </div>
                    </div>
                </div>
            `;
        });

        instancesHtml += `
                </div> <!-- instances-container -->
                <div class="button-container" style="text-align: center; margin-top: 15px;">
                    <button type="button" class="add-instance-btn add-whisparr-instance-btn">
                        <i class="fas fa-plus"></i> Add Whisparr V2 Instance (${settings.instances.length}/9)
                    </button>
                </div>
            </div> <!-- settings-group -->
        `;

        // Search Settings
        let searchSettingsHtml = `
            <div class="settings-group">
                <h3>Search Settings</h3>
                <div class="setting-item">
                    <label for="whisparr_hunt_missing_items"><span class="info-icon" title="Number of missing items to search per cycle (0 = disabled)"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Missing Search:</label>
                    <input type="number" id="whisparr_hunt_missing_items" name="hunt_missing_items" min="0" value="${settings.hunt_missing_items !== undefined ? settings.hunt_missing_items : 1}">
                    <p class="setting-help">Number of missing items to search per cycle (0 to disable)</p>
                </div>
                <div class="setting-item">
                    <label for="whisparr_hunt_upgrade_items"><span class="info-icon" title="Number of items to search for quality upgrades per cycle (0 = disabled)"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Upgrade Search:</label>
                    <input type="number" id="whisparr_hunt_upgrade_items" name="hunt_upgrade_items" min="0" value="${settings.hunt_upgrade_items !== undefined ? settings.hunt_upgrade_items : 0}">
                    <p class="setting-help">Number of items to search for quality upgrades per cycle (0 to disable)</p>
                </div>
                <div class="setting-item">
                    <label for="whisparr_sleep_duration"><span class="info-icon" title="Seconds to wait between search cycles"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Sleep Duration:</label>
                    <input type="number" id="whisparr_sleep_duration" name="sleep_duration" min="60" value="${settings.sleep_duration !== undefined ? settings.sleep_duration : 900}">
                    <p class="setting-help">Time in seconds between processing cycles</p>
                </div>
                <div class="setting-item">
                    <label for="whisparr_hourly_cap"><span class="info-icon" title="Max API requests per hour to avoid rate limiting"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;API Cap - Hourly:</label>
                    <input type="number" id="whisparr_hourly_cap" name="hourly_cap" min="1" max="500" value="${settings.hourly_cap !== undefined ? settings.hourly_cap : 20}">
                    <p class="setting-help">Maximum API requests per hour (helps prevent rate limiting)</p>
                    <p class="setting-help" style="color: #cc0000; font-weight: bold;">Setting this too high will risk your accounts being banned! You have been warned!</p>
                </div>
            </div>
            
            <div class="settings-group">
                <h3>Additional Options</h3>
                <div class="setting-item">
                    <label for="whisparr_monitored_only"><span class="info-icon" title="Only process items marked as monitored in Whisparr"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Monitored Only:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="whisparr_monitored_only" name="monitored_only" ${settings.monitored_only !== false ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Only search for monitored items</p>
                </div>
                <div class="setting-item">
                    <label for="whisparr_skip_future_releases"><span class="info-icon" title="Skip items with future release dates"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Skip Future Releases:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="whisparr_skip_future_releases" name="skip_future_releases" ${settings.skip_future_releases !== false ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Skip searching for scenes with future release dates</p>
                </div>
            </div>
        `;

        // Set the content
        container.innerHTML = instancesHtml + searchSettingsHtml;

        // Add event listeners for the instance management
        this.setupInstanceManagement(container, 'whisparr', settings.instances.length);
        
        // Update duration display
        this.updateDurationDisplay();
    },
    
    // Generate Eros settings form
    generateErosForm: function(container, settings = {}) {
        // Add data-app-type attribute to container
        container.setAttribute('data-app-type', 'eros');
        
        // Make sure the instances array exists
        if (!settings.instances || !Array.isArray(settings.instances) || settings.instances.length === 0) {
            settings.instances = [{
                name: "Default",
                api_url: "",
                api_key: "",
                enabled: false
            }];
        }

        // Create a container for instances
        let instancesHtml = `
            <div class="settings-group">
                <h3>Whisparr V3 Instances</h3>
                <div class="instances-container">
        `;

        // Generate form elements for each instance
        settings.instances.forEach((instance, index) => {
            instancesHtml += `
                <div class="instance-item" data-instance-id="${index}">
                    <div class="instance-header">
                        ${SettingsForms.generateInstanceIdentity(index, instance.name)}
                        <div class="instance-actions">
                            ${index > 0 ? '<button type="button" class="remove-instance-btn">Remove</button>' : ''}
                            <button type="button" class="test-connection-btn" data-instance="${index}" style="margin-left: 10px;">
                                <i class="fas fa-plug"></i> Test Connection
                            </button>
                        </div>
                    </div>
                    <div class="instance-content">
                        <div class="setting-item">
                            <label for="eros-name-${index}"><span class="info-icon" title="A friendly label to identify this instance in the UI"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Name:</label>
                            <input type="text" id="eros-name-${index}" name="name" value="${SettingsForms.escapeHtml(instance.name || '')}" placeholder="Friendly name for this Whisparr V3 instance">
                            <p class="setting-help">Friendly name for this Whisparr V3 instance. “Default” is reserved for the disabled placeholder.</p>
                        </div>
                        <div class="setting-item">
                            <label for="eros-url-${index}"><span class="info-icon" title="The base URL of your Whisparr V3 instance, e.g. http://whisparr:6969"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;URL:</label>
                            <input type="text" id="eros-url-${index}" name="api_url" value="${SettingsForms.escapeHtml(instance.api_url || '')}" placeholder="Base URL for Whisparr V3 (e.g., http://localhost:6969)">
                            <p class="setting-help">Base URL for Whisparr V3 (e.g., http://localhost:6969)</p>
                        </div>
                        <div class="setting-item">
                            <label for="eros-key-${index}"><span class="info-icon" title="Found in your *arr app under Settings > General > API Key"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;API Key:</label>
                            <input type="text" id="eros-key-${index}" name="api_key" value="${SettingsForms.escapeHtml(instance.api_key || '')}" placeholder="API key for Whisparr V3">
                            <p class="setting-help">API key for Whisparr V3</p>
                        </div>
                        <div class="setting-item">
                            <label for="eros-enabled-${index}"><span class="info-icon" title="Toggle this instance on or off without removing it"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Enabled:</label>
                            <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                                <input type="checkbox" id="eros-enabled-${index}" name="enabled" ${instance.enabled === true ? 'checked' : ''}>
                                <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                            </label>
                        </div>
                    </div>
                </div>
            `;
        });

        instancesHtml += `
                </div> <!-- instances-container -->
                <div class="button-container" style="text-align: center; margin-top: 15px;">
                    <button type="button" class="add-instance-btn add-eros-instance-btn">
                        <i class="fas fa-plus"></i> Add Whisparr V3 Instance (${settings.instances.length}/9)
                    </button>
                </div>
            </div> <!-- settings-group -->
        `;

        // Search Mode dropdown
        let searchSettingsHtml = `
            <div class="settings-group">
                <h3>Search Settings</h3>
                <div class="setting-item">
                    <label for="eros_search_mode"><span class="info-icon" title="Strategy for searching missing and upgrade content"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Search Mode:</label>
                    <select id="eros_search_mode" name="search_mode">
                        <option value="movie" ${settings.search_mode === 'movie' || !settings.search_mode ? 'selected' : ''}>Movie</option>
                        <option value="scene" ${settings.search_mode === 'scene' ? 'selected' : ''}>Scene</option>
                    </select>
                    <p class="setting-help">How to search for missing and upgradable Whisparr V3 content (Movie-based or Scene-based)</p>
                </div>
                <div class="setting-item">
                    <label for="eros_hunt_missing_items"><span class="info-icon" title="Number of missing items to search per cycle (0 = disabled)"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Missing Search:</label>
                    <input type="number" id="eros_hunt_missing_items" name="hunt_missing_items" min="0" value="${settings.hunt_missing_items !== undefined ? settings.hunt_missing_items : 1}">
                    <p class="setting-help">Number of missing items to search per cycle (0 to disable)</p>
                </div>
                <div class="setting-item">
                    <label for="eros_hunt_upgrade_items"><span class="info-icon" title="Number of items to search for quality upgrades per cycle (0 = disabled)"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Upgrade Search:</label>
                    <input type="number" id="eros_hunt_upgrade_items" name="hunt_upgrade_items" min="0" value="${settings.hunt_upgrade_items !== undefined ? settings.hunt_upgrade_items : 0}">
                    <p class="setting-help">Number of items to search for quality upgrades per cycle (0 to disable)</p>
                </div>
                <div class="setting-item">
                    <label for="eros_sleep_duration"><span class="info-icon" title="Seconds to wait between search cycles"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Sleep Duration:</label>
                    <input type="number" id="eros_sleep_duration" name="sleep_duration" min="60" value="${settings.sleep_duration !== undefined ? settings.sleep_duration : 900}">
                    <p class="setting-help">Time in seconds between processing cycles</p>
                </div>
                <div class="setting-item">
                    <label for="eros_hourly_cap"><span class="info-icon" title="Max API requests per hour to avoid rate limiting"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;API Cap - Hourly:</label>
                    <input type="number" id="eros_hourly_cap" name="hourly_cap" min="1" max="500" value="${settings.hourly_cap !== undefined ? settings.hourly_cap : 20}">
                    <p class="setting-help">Maximum API requests per hour (helps prevent rate limiting)</p>
                    <p class="setting-help" style="color: #cc0000; font-weight: bold;">Setting this too high will risk your accounts being banned! You have been warned!</p>
                </div>
            </div>
            
            <div class="settings-group">
                <h3>Additional Options</h3>
                <div class="setting-item">
                    <label for="eros_monitored_only"><span class="info-icon" title="Only process items marked as monitored"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Monitored Only:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="eros_monitored_only" name="monitored_only" ${settings.monitored_only !== false ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Only search for monitored items</p>
                </div>
                <div class="setting-item">
                    <label for="eros_skip_future_releases"><span class="info-icon" title="Skip items with future release dates"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Skip Future Releases:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="eros_skip_future_releases" name="skip_future_releases" ${settings.skip_future_releases !== false ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Skip searching for scenes with future release dates</p>
                </div>
            </div>
        `;

        // Set the content
        container.innerHTML = instancesHtml + searchSettingsHtml;

        // Add event listeners for the instance management
        this.setupInstanceManagement(container, 'eros', settings.instances.length);
        
        // Update duration display
        this.updateDurationDisplay();
    },
    
    // Generate Swaparr settings form
    generateSwaparrForm: function(container, settings = {}, allSettings = null) {
        // Add data-app-type attribute to container
        container.setAttribute('data-app-type', 'swaparr');

        const swaparrApps = [
            ['sonarr', 'Sonarr'],
            ['radarr', 'Radarr'],
            ['lidarr', 'Lidarr'],
            ['readarr', 'Readarr'],
            ['whisparr', 'Whisparr V2'],
            ['eros', 'Whisparr V3']
        ];
        const appInstances = settings.app_instances && typeof settings.app_instances === 'object' ? settings.app_instances : {};
        const sourceSettings = allSettings || window.neutarrUI?.originalSettings || {};
        const escapeHtml = window.NeutArrUtils?.escapeHtml || function(value) {
            return String(value).replace(/[&<>"']/g, char => ({
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#39;'
            })[char]);
        };
        const escapeAttr = escapeHtml;

        const getEnabledInstances = (app) => {
            const appForm = document.getElementById(`${app}Settings`);
            if (appForm) {
                const formInstances = Array.from(appForm.querySelectorAll('.instance-item, .instance-panel'))
                    .map((instance, index) => {
                        const name = instance.querySelector('input[name="name"]')?.value?.trim();
                        const enabled = instance.querySelector('input[name="enabled"]')?.checked === true;
                        return { name: name || `Instance ${index + 1}`, enabled };
                    });
                if (formInstances.length > 0) {
                    return formInstances.filter(instance => instance.enabled === true);
                }
            }

            if (Array.isArray(sourceSettings[app]?.instances) && sourceSettings[app].instances.length > 0) {
                return sourceSettings[app].instances.filter(instance => instance?.enabled === true);
            }

            return [];
        };

        const instanceToggleGroups = swaparrApps.map(([app, label]) => {
            const instances = getEnabledInstances(app);
            if (instances.length === 0) return '';

            const instanceToggles = appInstances[app] && typeof appInstances[app] === 'object' ? appInstances[app] : {};
            const rows = instances.map((instance, index) => {
                const instanceName = instance.name || `Instance ${index + 1}`;
                const enabled = instanceToggles[instanceName] === true;
                const checked = settings.enabled ? enabled : false;
                return `
                            <label><input type="checkbox" name="swaparr_instance_enabled" data-app="${app}" data-instance="${escapeAttr(instanceName)}" data-default-enabled="${enabled ? 'true' : 'false'}" ${checked ? 'checked' : ''} ${settings.enabled ? '' : 'disabled'}> ${escapeHtml(instanceName)}</label>
                `;
            }).join('');

            return `
                        <fieldset class="swaparr-app-instance-group">
                            <legend>${label}</legend>
                            <div class="checkbox-group">
                                ${rows}
                            </div>
                        </fieldset>
            `;
        }).filter(Boolean);
        const instanceToggleHtml = instanceToggleGroups.length > 0
            ? instanceToggleGroups.join('')
            : `
                        <div class="swaparr-instances-empty" role="status">
                            No app instances are enabled. Enable and configure an instance in its app settings to make it available to Swaparr.
                        </div>
            `;
        
        container.innerHTML = `
            <div class="settings-group">
                <h3>Swaparr (Beta) - Only For Torrent Users</h3>
                <div class="swaparr-intro">
                    <p>Swaparr addresses the issue of stalled downloads. Visit Swaparr's <a href="https://github.com/ThijmenGThN/swaparr" target="_blank">GitHub</a> for more information and support the developer!</p>
                </div>
            </div>

            <div class="settings-group">
                <h3>Swaparr Settings</h3>
                <div class="setting-item">
                    <label for="swaparr_enabled"><span class="info-icon" title="Automatically manage stalled downloads across your *arr apps"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Enable Swaparr:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="swaparr_enabled" ${settings.enabled ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Enable automatic handling of stalled downloads</p>
                </div>
                <div class="setting-item">
                    <label><span class="info-icon" title="Choose which app instances Swaparr manages"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Enabled Instances:</label>
                    <div id="swaparr_app_instances">
                        ${instanceToggleHtml}
                    </div>
                    <p class="setting-help">Only enabled app instances appear here. Uncheck an instance if Swaparr should leave its stalled downloads alone.</p>
                </div>
                <div class="setting-item">
                    <label for="swaparr_max_strikes"><span class="info-icon" title="Number of strikes before a stalled download is removed"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Maximum Strikes:</label>
                    <input type="number" id="swaparr_max_strikes" min="1" max="10" value="${settings.max_strikes || 3}">
                    <p class="setting-help">Number of strikes before removing a stalled download</p>
                </div>
                <div class="setting-item">
                    <label for="swaparr_max_download_time"><span class="info-icon" title="Maximum time in minutes before a download is considered stalled"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Max Download Time:</label>
                    <input type="text" id="swaparr_max_download_time" value="${SettingsForms.escapeHtml(settings.max_download_time || '2h')}">
                    <p class="setting-help">Maximum time a download can be stalled (e.g., 30m, 2h, 1d)</p>
                </div>
                <div class="setting-item">
                    <label for="swaparr_ignore_above_size"><span class="info-icon" title="Skip downloads larger than this size (in GB)"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Ignore Above Size:</label>
                    <input type="text" id="swaparr_ignore_above_size" value="${SettingsForms.escapeHtml(settings.ignore_above_size || '25GB')}">
                    <p class="setting-help">Ignore files larger than this size (e.g., 1GB, 25GB, 1TB)</p>
                </div>
                <div class="setting-item">
                    <label for="swaparr_remove_from_client"><span class="info-icon" title="Also remove the download from the torrent/usenet client"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Remove From Client:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="swaparr_remove_from_client" ${settings.remove_from_client !== false ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Remove the download from the torrent/usenet client when removed</p>
                </div>
                <div class="setting-item">
                    <label for="swaparr_dry_run"><span class="info-icon" title="Test mode - logs actions without actually removing downloads"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Dry Run Mode:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="swaparr_dry_run" ${settings.dry_run === true ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Log actions but don't actually remove downloads. Useful for testing the first time!</p>
                </div>
            </div>
            
            <div class="settings-group">
                <h3>Swaparr Status</h3>
                <div id="swaparr_status_container">
                    <div class="button-container" style="display: flex; justify-content: flex-end; margin-bottom: 15px;">
                        <button type="button" id="reset_swaparr_strikes" style="background-color: #e74c3c; color: white; border: none; padding: 5px 10px; border-radius: 4px; font-size: 0.9em; cursor: pointer;">
                            <i class="fas fa-trash"></i> Reset
                        </button>
                    </div>
                    <div id="swaparr_status" class="status-display">
                        <p>Loading Swaparr status...</p>
                    </div>
                </div>
            </div>
        `;

        const swaparrEnabledInput = container.querySelector('#swaparr_enabled');
        const syncInstanceToggles = () => {
            const enabled = swaparrEnabledInput?.checked === true;
            container.querySelectorAll('input[name="swaparr_instance_enabled"]').forEach(input => {
                input.disabled = !enabled;
                input.checked = enabled ? input.dataset.defaultEnabled !== 'false' : false;
            });
        };
        swaparrEnabledInput?.addEventListener('change', syncInstanceToggles);
        syncInstanceToggles();
        
        // Load Swaparr status automatically
        const resetStrikesBtn = container.querySelector('#reset_swaparr_strikes');
        const statusContainer = container.querySelector('#swaparr_status');
        
        fetch('/api/swaparr/status')
            .then(response => response.json())
            .then(data => {
                let statusHTML = '';
                
                // Add stats for each app if available
                if (data.statistics && Object.keys(data.statistics).length > 0) {
                    statusHTML += '<ul>';
                    
                    const esc = NeutArrUtils.escapeHtml;
                    for (const [app, stats] of Object.entries(data.statistics)) {
                        statusHTML += `<li><strong>${esc(app).toUpperCase()}</strong>: `;
                        if (stats.error) {
                            statusHTML += `Error: ${esc(stats.error)}</li>`;
                        } else {
                            statusHTML += `${stats.currently_striked} currently striked, ${stats.removed} removed (${stats.total_tracked} total tracked)</li>`;
                        }
                    }

                    statusHTML += '</ul>';
                } else {
                    statusHTML += '<p>No statistics available yet.</p>';
                }

                statusContainer.innerHTML = statusHTML;
            })
            .catch(error => {
                console.error('Error loading Swaparr status:', error);
                statusContainer.innerHTML = `<p>Error fetching status: ${NeutArrUtils.escapeHtml(error.message)}</p>`;
            });
            
        // Add event listener for the Reset Strikes button
        if (resetStrikesBtn) {
            resetStrikesBtn.addEventListener('click', function() {
                if (confirm('Are you sure you want to reset all Swaparr strikes? This will clear the strike history for all apps.')) {
                    statusContainer.innerHTML = '<p>Resetting strikes...</p>';
                    
                    fetch('/api/swaparr/reset', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify({})
                    })
                    .then(response => response.json())
                    .then(data => {
                        if (data.success) {
                            statusContainer.innerHTML = `<p>Success: ${NeutArrUtils.escapeHtml(data.message)}</p>`;
                            // Reload status after a short delay
                            setTimeout(() => {
                                fetch('/api/swaparr/status')
                                    .then(response => response.json())
                                    .then(data => {
                                        let statusHTML = '';
                                        if (data.statistics && Object.keys(data.statistics).length > 0) {
                                            statusHTML += '<ul>';
                                            const esc = NeutArrUtils.escapeHtml;
                                            for (const [app, stats] of Object.entries(data.statistics)) {
                                                statusHTML += `<li><strong>${esc(app).toUpperCase()}</strong>: `;
                                                if (stats.error) {
                                                    statusHTML += `Error: ${esc(stats.error)}</li>`;
                                                } else {
                                                    statusHTML += `${stats.currently_striked} currently striked, ${stats.removed} removed (${stats.total_tracked} total tracked)</li>`;
                                                }
                                            }
                                            statusHTML += '</ul>';
                                        } else {
                                            statusHTML += '<p>No statistics available yet.</p>';
                                        }
                                        statusContainer.innerHTML = statusHTML;
                                    });
                            }, 1000);
                        } else {
                            statusContainer.innerHTML = `<p>Error: ${NeutArrUtils.escapeHtml(data.message)}</p>`;
                        }
                    })
                    .catch(error => {
                        statusContainer.innerHTML = `<p>Error resetting strikes: ${NeutArrUtils.escapeHtml(error.message)}</p>`;
                    });
                }
            });
        } else if (!resetStrikesBtn) {
            console.warn('Could not find #reset_swaparr_strikes to attach listener.');
        } else {
             console.warn('neutarrUI or neutarrUI.resetStatefulManagement is not available.');
        }

        // Add confirmation dialog for local access bypass toggle
        const localAccessBypassCheckbox = container.querySelector('#local_access_bypass');
        if (localAccessBypassCheckbox) {
            // Store original state
            const originalState = localAccessBypassCheckbox.checked;
            
            localAccessBypassCheckbox.addEventListener('change', function() {
                const newState = this.checked;
                
                // Preview the UI changes immediately, but they'll be reverted if user doesn't save
                if (typeof neutarrUI !== 'undefined' && typeof neutarrUI.updateUIForLocalAccessBypass === 'function') {
                    neutarrUI.updateUIForLocalAccessBypass(newState);
                }
                // Also ensure the main app knows settings have changed if the preview runs
                if (typeof neutarrUI !== 'undefined' && typeof neutarrUI.markSettingsAsChanged === 'function') {
                     neutarrUI.markSettingsAsChanged();
                }
            });
        }
    },

    // Format date nicely for display
    formatDate: function(date) {
        if (!date) return 'Never';
        
        const options = {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true
        };
        
        return date.toLocaleString('en-US', options);
    },
    
    // Get settings from form
    getFormSettings: function(container, appType) {
        let settings = {};
        
        // Helper function to get input value with fallback
        function getInputValue(selector, defaultValue) {
            const element = container.querySelector(selector);
            if (!element) return defaultValue;
            
            if (element.type === 'checkbox') {
                return element.checked;
            } else if (element.type === 'number') {
                const parsedValue = parseInt(element.value);
                return !isNaN(parsedValue) ? parsedValue : defaultValue;
            } else {
                return element.value || defaultValue;
            }
        }
        
        // For the general settings form, collect settings including advanced settings
        if (appType === 'general') {
            settings.check_for_updates = getInputValue('#check_for_updates', true);
            settings.debug_mode = getInputValue('#debug_mode', false);
            settings.api_timeout = getInputValue('#api_timeout', 120);
            settings.command_wait_delay = getInputValue('#command_wait_delay', 1);
            settings.command_wait_attempts = getInputValue('#command_wait_attempts', 600);
            settings.minimum_download_queue_size = getInputValue('#minimum_download_queue_size', -1);
            settings.log_refresh_interval_seconds = getInputValue('#log_refresh_interval_seconds', 30);
            settings.ssl_verify = getInputValue('#ssl_verify', true);
            settings.stateful_management_hours = getInputValue('#stateful_management_hours', 168);
            
            // Handle the auth_mode dropdown
            const authMode = container.querySelector('#auth_mode')?.value || 'login';
            
            // Save the auth_mode value directly
            settings.auth_mode = authMode;
            settings.local_bypass_cidrs = container.querySelector('#local_bypass_cidrs')?.value || '';
            
            // Set the appropriate flags based on the selected auth mode
            switch (authMode) {
                case 'local_bypass':
                    settings.local_access_bypass = true;
                    settings.proxy_auth_bypass = false;
                    break;
                case 'no_login':
                    settings.local_access_bypass = false;
                    settings.proxy_auth_bypass = true;
                    break;
                case 'login':
                default:
                    settings.local_access_bypass = false;
                    settings.proxy_auth_bypass = false;
                    break;
            }
        }
        
        // For other app types, collect settings
        else {
            // Handle instances differently
            const instances = [];
            // Find instance containers with both old and new class names
            const instanceContainers = container.querySelectorAll('.instance-item, .instance-panel');
            
            // Collect instance data with improved error handling
            instanceContainers.forEach((instance, index) => {
                const nameInput = instance.querySelector('input[name="name"]');
                const urlInput = instance.querySelector('input[name="api_url"]');
                const keyInput = instance.querySelector('input[name="api_key"]');
                const enabledInput = instance.querySelector('input[name="enabled"]');
                
                const name = nameInput ? nameInput.value : null;
                const url = urlInput ? urlInput.value : null;
                const key = keyInput ? keyInput.value : null;
                const enabled = enabledInput ? enabledInput.checked : false;
                
                if (!name || !url || !key) {
                    console.warn(`Instance ${index} is missing required fields`);
                }
                
                const instanceObj = {
                    name: name || `Instance ${index + 1}`,
                    api_url: url || "",
                    api_key: key || "",
                    enabled: enabled
                };
                
                instances.push(instanceObj);
            });
            
            // Ensure we always have at least one instance
            if (instances.length === 0) {
                console.warn('No instances found, adding a default empty instance');
                instances.push({
                    name: 'Default',
                    api_url: '',
                    api_key: '',
                    enabled: false
                });
            }
            
            settings.instances = instances;
            
            // Add app-specific settings
            if (appType === 'sonarr') {
                settings.hunt_missing_mode = getInputValue('#sonarr-hunt-missing-mode', 'episodes');
                settings.upgrade_mode = getInputValue('#sonarr-upgrade-mode', 'episodes');
                settings.hunt_missing_items = getInputValue('#sonarr-hunt-missing-items', 1);
                settings.hunt_upgrade_items = getInputValue('#sonarr-hunt-upgrade-items', 0);
                settings.sleep_duration = getInputValue('#sonarr_sleep_duration', 900);
                settings.missing_search_interval = SettingsForms.readSearchInterval(
                    container.querySelector('#sonarr_missing_search_interval'), 'Missing'
                );
                settings.upgrade_search_interval = SettingsForms.readSearchInterval(
                    container.querySelector('#sonarr_upgrade_search_interval'), 'Upgrade'
                );
                settings.hourly_cap = getInputValue('#sonarr_hourly_cap', 20);
                settings.monitored_only = getInputValue('#sonarr_monitored_only', true);
                settings.skip_future_episodes = getInputValue('#sonarr_skip_future_episodes', true);

            } 
            else if (appType === 'radarr') {
                settings.hunt_missing_movies = getInputValue('#radarr_hunt_missing_movies', 1);
                settings.hunt_upgrade_movies = getInputValue('#radarr_hunt_upgrade_movies', 0);
                settings.sleep_duration = getInputValue('#radarr_sleep_duration', 900);
                settings.missing_search_interval = SettingsForms.readSearchInterval(
                    container.querySelector('#radarr_missing_search_interval'), 'Missing'
                );
                settings.upgrade_search_interval = SettingsForms.readSearchInterval(
                    container.querySelector('#radarr_upgrade_search_interval'), 'Upgrade'
                );
                settings.hourly_cap = getInputValue('#radarr_hourly_cap', 20);
                settings.monitored_only = getInputValue('#radarr_monitored_only', true);
                settings.skip_future_releases = getInputValue('#radarr_skip_future_releases', true);
                settings.respect_minimum_availability = getInputValue('#radarr_respect_minimum_availability', true);

                const selectedReleaseTypes = Array.from(
                    container.querySelectorAll('input[name="radarr_release_types"]:checked')
                ).map(input => input.value);
                settings.release_types = selectedReleaseTypes.length ? selectedReleaseTypes : ['physical'];
                settings.release_type = settings.release_types[0];
            } 
            else if (appType === 'lidarr') {
                settings.hunt_missing_items = getInputValue('#lidarr_hunt_missing_items', 1);
                settings.hunt_upgrade_items = getInputValue('#lidarr_hunt_upgrade_items', 0);
                settings.hunt_missing_mode = getInputValue('#lidarr_hunt_missing_mode', 'artist');
                settings.monitored_only = getInputValue('#lidarr_monitored_only', true);
                settings.sleep_duration = getInputValue('#lidarr_sleep_duration', 900);
                settings.hourly_cap = getInputValue('#lidarr_hourly_cap', 20);
            } 
            else if (appType === 'readarr') {
                settings.hunt_missing_books = getInputValue('#readarr_hunt_missing_books', 1);
                settings.hunt_upgrade_books = getInputValue('#readarr_hunt_upgrade_books', 0);
                settings.monitored_only = getInputValue('#readarr_monitored_only', true);
                settings.skip_future_releases = getInputValue('#readarr_skip_future_releases', true);

                settings.sleep_duration = getInputValue('#readarr_sleep_duration', 900);
                settings.hourly_cap = getInputValue('#readarr_hourly_cap', 20);
            } 
            else if (appType === 'whisparr') {
                settings.hunt_missing_items = getInputValue('#whisparr_hunt_missing_items', 1);
                settings.hunt_upgrade_items = getInputValue('#whisparr_hunt_upgrade_items', 0);
                settings.monitored_only = getInputValue('#whisparr_monitored_only', true);
                settings.whisparr_version = getInputValue('#whisparr-api-version', 'v3');
                settings.skip_future_releases = getInputValue('#whisparr_skip_future_releases', true);

                settings.sleep_duration = getInputValue('#whisparr_sleep_duration', 900);
                settings.hourly_cap = getInputValue('#whisparr_hourly_cap', 20);
            }
            else if (appType === 'eros') {
                settings.search_mode = getInputValue('#eros_search_mode', 'movie');
                settings.hunt_missing_items = getInputValue('#eros_hunt_missing_items', 1);
                settings.hunt_upgrade_items = getInputValue('#eros_hunt_upgrade_items', 0);
                settings.monitored_only = getInputValue('#eros_monitored_only', true);
                settings.skip_future_releases = getInputValue('#eros_skip_future_releases', true);

                settings.sleep_duration = getInputValue('#eros_sleep_duration', 900);
                settings.hourly_cap = getInputValue('#eros_hourly_cap', 20);
            }
            else if (appType === 'swaparr') {
                settings.enabled = getInputValue('#swaparr_enabled', false);
                settings.max_strikes = getInputValue('#swaparr_max_strikes', 3);
                settings.max_download_time = getInputValue('#swaparr_max_download_time', '2h');
                settings.ignore_above_size = getInputValue('#swaparr_ignore_above_size', '25GB');
                settings.remove_from_client = getInputValue('#swaparr_remove_from_client', true);
                settings.dry_run = getInputValue('#swaparr_dry_run', false);

                settings.app_enabled = {};
                settings.app_instances = {};
                ['sonarr', 'radarr', 'lidarr', 'readarr', 'whisparr', 'eros'].forEach(app => {
                    settings.app_enabled[app] = false;
                    settings.app_instances[app] = {};
                });
                container.querySelectorAll('input[name="swaparr_instance_enabled"]').forEach(input => {
                    const app = input.dataset.app;
                    const instance = input.dataset.instance;
                    if (!app || !instance) return;
                    if (!settings.app_instances[app]) settings.app_instances[app] = {};
                    const enabled = settings.enabled ? input.checked : input.dataset.defaultEnabled !== 'false';
                    settings.app_instances[app][instance] = enabled;
                    if (enabled) settings.app_enabled[app] = true;
                });
            }
        }
        
        console.log('Collected settings for', appType, settings);
        return settings;
    },
    
    // Generate General settings form
    generateGeneralForm: function(container, settings = {}) {
        // Add data-app-type attribute to container
        container.setAttribute('data-app-type', 'general');
        const localBypassCidrs = SettingsForms.escapeHtml(SettingsForms.formatLocalBypassCidrs(settings.local_bypass_cidrs));
        const appearance = window.NeutArrAppearance?.get() || {
            theme: 'midnight',
            density: 'comfortable'
        };
        const appearanceThemes = window.NeutArrAppearance?.themes || {
            midnight: { label: 'Midnight Indigo' }
        };
        const appearanceThemeOptions = Object.entries(appearanceThemes)
            .map(([value, theme]) => {
                const selected = appearance.theme === value ? ' selected' : '';
                return `<option value="${SettingsForms.escapeHtml(value)}"${selected}>${SettingsForms.escapeHtml(theme.label)}</option>`;
            })
            .join('');
        
        container.innerHTML = `
            <div class="settings-group appearance-settings">
                <h3>Appearance</h3>
                <p class="appearance-intro">Personalize this browser's NeutArr interface. Appearance changes apply immediately and save automatically on this device.</p>
                <div class="setting-item">
                    <label for="interface_theme"><span class="info-icon" title="Choose a color palette for the NeutArr interface"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Interface Theme:</label>
                    <select id="interface_theme" data-local-preference="true">
                        ${appearanceThemeOptions}
                    </select>
                    <p class="setting-help">Changes the interface palette without affecting other users or browsers.</p>
                </div>
                <div class="setting-item">
                    <label for="interface_density"><span class="info-icon" title="Choose how much spacing is used throughout the interface"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Layout Density:</label>
                    <select id="interface_density" data-local-preference="true">
                        <option value="comfortable" ${appearance.density === 'comfortable' ? 'selected' : ''}>Comfortable</option>
                        <option value="compact" ${appearance.density === 'compact' ? 'selected' : ''}>Compact</option>
                    </select>
                    <p class="setting-help">Compact mode reduces navigation, card, and form spacing.</p>
                </div>
                <div id="appearance_status" class="appearance-status" role="status" aria-live="polite">
                    Appearance preferences are saved in this browser.
                </div>
            </div>

            <div class="settings-group system-settings">
                <h3>System Settings</h3>
                <div class="setting-item toggle-setting-item">
                    <label for="check_for_updates"><span class="info-icon" title="Periodically check for new versions (informational only)"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Check for Updates:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="check_for_updates" ${settings.check_for_updates !== false ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Automatically check for NeutArr updates</p>
                </div>
                <div class="setting-item toggle-setting-item">
                    <label for="debug_mode"><span class="info-icon" title="Enable verbose logging for troubleshooting"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Debug Mode:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="debug_mode" ${settings.debug_mode === true ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Enable verbose logging for troubleshooting (applies to all apps)</p>
                </div>
            </div>
            
            <div class="settings-group stateful-settings">
                <div class="stateful-header-row">
                    <h3>Stateful Management</h3>
                    <!-- Original reset button removed, now using emergency button -->
                </div>
                <div id="stateful-section" class="setting-info-block">
                    <div id="stateful-notification" class="notification error" style="display: none;">
                        Failed to load stateful management info. Check logs for details.
                    </div>
                    <div class="info-container">
                        <div class="date-info-block">
                            <div class="date-label">Initial State Created:</div>
                            <div id="stateful_initial_state" class="date-value">Loading...</div>
                        </div>
                        <div class="date-info-block">
                            <div class="date-label">State Reset Date:</div>
                            <div id="stateful_expires_date" class="date-value">Loading...</div>
                        </div>
                    </div>
                </div>
                <div class="setting-item">
                    <label for="stateful_management_hours"><span class="info-icon" title="Hours before search state resets, allowing items to be re-searched"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;State Reset (Hours):</label>
                    <input type="number" id="stateful_management_hours" min="1" value="${settings.stateful_management_hours || 168}" style="width: 50% !important; max-width: 200px !important; box-sizing: border-box !important; margin: 0 !important; padding: 8px 12px !important; border-radius: 4px !important; display: block !important; text-align: left !important;">
                    <p class="setting-help">Hours before resetting processed media state (<span id="stateful_management_days">${((settings.stateful_management_hours || 168) / 24).toFixed(1)} days</span>)</p>
                    <p class="setting-help reset-help">Reset clears all processed media IDs to allow reprocessing</p>
                </div>
            </div>
            
            <div class="settings-group">
                <h3>Security</h3>
                <div class="setting-item">
                    <label for="auth_mode"><span class="info-icon" title="Controls how users authenticate (forms, basic auth, or disabled)"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Authentication Mode:</label>
                    <select id="auth_mode" name="auth_mode" style="width: 300px; padding: 8px 12px; border-radius: 6px; cursor: pointer; border: 1px solid rgba(255, 255, 255, 0.1); background-color: #1f2937; color: #d1d5db; background-image: url('data:image/svg+xml;utf8,<svg fill=\'white\' height=\'24\' viewBox=\'0 0 24 24\' width=\'24\' xmlns=\'http://www.w3.org/2000/svg\'><path d=\'M7 10l5 5 5-5z\'/><path d=\'M0 0h24v24H0z\' fill=\'none\'/></svg>'); background-repeat: no-repeat; background-position: right 8px center; -webkit-appearance: none; -moz-appearance: none; appearance: none;">
                        <option value="login" ${(settings.auth_mode === 'login' || (!settings.auth_mode && !settings.local_access_bypass && !settings.proxy_auth_bypass)) ? 'selected' : ''}>Login Mode</option>
                        <option value="local_bypass" ${(settings.auth_mode === 'local_bypass' || (!settings.auth_mode && settings.local_access_bypass === true && !settings.proxy_auth_bypass)) ? 'selected' : ''}>Local Bypass Mode</option>
                        <option value="no_login" ${(settings.auth_mode === 'no_login' || (!settings.auth_mode && settings.proxy_auth_bypass === true)) ? 'selected' : ''}>Proxy Auth Mode</option>
                    </select>
                    <p class="setting-help">
                        <strong>Login Mode:</strong> Standard login required for all connections<br>
                        <strong>Local Bypass Mode:</strong> Connections from the CIDR ranges below bypass login<br>
                        <strong>Proxy Auth Mode:</strong> Trust an identity header only from reverse proxies listed in <code>TRUSTED_PROXIES</code>
                    </p>
                    <p id="proxy_auth_requirements" class="setting-help warning" style="color: #ff6b6b; display: ${(settings.auth_mode === 'no_login' || (!settings.auth_mode && settings.proxy_auth_bypass === true)) ? 'block' : 'none'};"><strong>Required for Proxy Auth Mode:</strong> Set <code>NEUTARR_PROXY_AUTH_HEADER</code>, configure <code>TRUSTED_PROXIES</code>, and make the proxy strip client-supplied copies of that header before setting it after authentication.</p>
                </div>
                <div class="setting-item" id="local_bypass_cidrs_container">
                    <label for="local_bypass_cidrs"><span class="info-icon" title="CIDR ranges allowed to skip the web login when Local Bypass Mode is selected"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Local Bypass CIDRs:</label>
                    <textarea id="local_bypass_cidrs" name="local_bypass_cidrs" rows="6" style="width: 50% !important; max-width: 460px !important; box-sizing: border-box !important; margin: 0 !important; padding: 8px 12px !important; border-radius: 4px !important; display: block !important; text-align: left !important; font-family: monospace;">${localBypassCidrs}</textarea>
                    <p class="setting-help">One CIDR range per line, or comma-separated. These ranges are only used by Local Bypass Mode.</p>
                    <p class="setting-help warning" style="color: #ffb86c;">Use the narrowest trusted proxy or LAN ranges that should skip NeutArr login.</p>
                </div>
                <div class="setting-item toggle-setting-item">
                    <label for="ssl_verify"><span class="info-icon" title="Verify SSL certificates when connecting to *arr instances"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Enable SSL Verify:</label>
                    <label class="toggle-switch" style="width:40px; height:20px; display:inline-block; position:relative;">
                        <input type="checkbox" id="ssl_verify" ${settings.ssl_verify === true ? 'checked' : ''}>
                        <span class="toggle-slider" style="position:absolute; cursor:pointer; top:0; left:0; right:0; bottom:0; background-color:#3d4353; border-radius:20px; transition:0.4s;"></span>
                    </label>
                    <p class="setting-help">Disable SSL certificate verification when using self-signed certificates in private networks.</p>
                </div>
            </div>
            
            <div class="settings-group">
                <h3>Advanced Settings</h3>
                <div class="setting-item">
                    <label for="api_timeout"><span class="info-icon" title="Seconds to wait for API responses before timing out"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;API Timeout:</label>
                    <input type="number" id="api_timeout" min="10" value="${settings.api_timeout !== undefined ? settings.api_timeout : 120}">
                    <p class="setting-help">API request timeout in seconds</p>
                </div>
                <div class="setting-item">
                    <label for="command_wait_delay"><span class="info-icon" title="Seconds to wait between checking if a command completed"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Command Wait Delay:</label>
                    <input type="number" id="command_wait_delay" min="1" value="${settings.command_wait_delay !== undefined ? settings.command_wait_delay : 1}">
                    <p class="setting-help">Delay between command status checks in seconds</p>
                </div>
                <div class="setting-item">
                    <label for="command_wait_attempts"><span class="info-icon" title="Number of times to check if a command completed before giving up"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;CMD Wait Attempts:</label>
                    <input type="number" id="command_wait_attempts" min="1" value="${settings.command_wait_attempts !== undefined ? settings.command_wait_attempts : 600}">
                    <p class="setting-help">Maximum number of attempts to check command status</p>
                </div>
                <div class="setting-item">
                    <label for="minimum_download_queue_size"><span class="info-icon" title="Skip searching when download queue exceeds this size"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Max DL Queue Size:</label>
                    <input type="number" id="minimum_download_queue_size" min="-1" value="${settings.minimum_download_queue_size !== undefined ? settings.minimum_download_queue_size : -1}">
                    <p class="setting-help">If the current download queue for an app instance exceeds this value, downloads will be skipped until the queue reduces. Set to -1 to disable this limit.</p>
                </div>
                <div class="setting-item">
                    <label for="log_refresh_interval_seconds"><span class="info-icon" title="Seconds between log display refreshes in the UI"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Log Refresh Interval:</label>
                    <input type="number" id="log_refresh_interval_seconds" min="5" value="${settings.log_refresh_interval_seconds !== undefined ? settings.log_refresh_interval_seconds : 30}">
                    <p class="setting-help">How often NeutArr refreshes logs from apps (seconds)</p>
                </div>
            </div>
        `;

        const themeSelect = container.querySelector('#interface_theme');
        const densitySelect = container.querySelector('#interface_density');
        const appearanceStatus = container.querySelector('#appearance_status');
        const updateAppearance = () => {
            if (!themeSelect || !densitySelect || !window.NeutArrAppearance) return;

            const selected = window.NeutArrAppearance.apply(
                themeSelect.value,
                densitySelect.value
            );
            const themeLabel = window.NeutArrAppearance.themes[selected.theme].label;
            if (appearanceStatus) {
                appearanceStatus.textContent = `${themeLabel} with ${selected.density} spacing is active.`;
            }
        };
        themeSelect?.addEventListener('change', updateAppearance);
        densitySelect?.addEventListener('change', updateAppearance);
        
        // Get hours input and days span elements once
        const statefulHoursInput = container.querySelector('#stateful_management_hours');
        const statefulDaysSpan = container.querySelector('#stateful_management_days');
        
        if (statefulHoursInput && statefulDaysSpan) {
            statefulHoursInput.addEventListener('input', function() {
                const hours = parseInt(this.value);
                const days = (hours / 24).toFixed(1);
                statefulDaysSpan.textContent = `${days} days`;
            });
        }

        const authModeSelect = container.querySelector('#auth_mode');
        const localBypassCidrsContainer = container.querySelector('#local_bypass_cidrs_container');
        const proxyAuthRequirements = container.querySelector('#proxy_auth_requirements');
        const updateAuthModeVisibility = () => {
            if (!authModeSelect) return;
            if (localBypassCidrsContainer) {
                localBypassCidrsContainer.style.display = authModeSelect.value === 'local_bypass' ? '' : 'none';
            }
            if (proxyAuthRequirements) {
                proxyAuthRequirements.style.display = authModeSelect.value === 'no_login' ? '' : 'none';
            }
        };
        if (authModeSelect) {
            authModeSelect.addEventListener('change', updateAuthModeVisibility);
            updateAuthModeVisibility();
        }
        
        // Load stateful management info
        const createdDateEl = document.getElementById('stateful_initial_state');
        const expiresDateEl = document.getElementById('stateful_expires_date');

        // Skip loading if neutarrUI has already loaded this data to prevent flashing
        if (window.neutarrUI && window.neutarrUI._cachedStatefulData) {
            console.log('[SettingsForms] Using existing neutarrUI cached stateful data');
            return; // Exit early - main.js already has this covered
        }
        
        // Only set to Loading if not already populated
        if (createdDateEl && (!createdDateEl.textContent || createdDateEl.textContent === 'N/A')) {
            createdDateEl.textContent = 'Loading...';
        }
        if (expiresDateEl && (!expiresDateEl.textContent || expiresDateEl.textContent === 'N/A')) {
            expiresDateEl.textContent = 'Loading...';
        }

        // Check if data is already cached in localStorage
        const cachedStatefulData = localStorage.getItem('neutarr-stateful-data');
        if (cachedStatefulData) {
            try {
                const parsedData = JSON.parse(cachedStatefulData);
                const cacheAge = Date.now() - parsedData.timestamp;
                
                // Use cache if it's less than 5 minutes old
                if (cacheAge < 300000) {
                    console.log('[SettingsForms] Using cached stateful data');
                    
                    if (createdDateEl && parsedData.created_at_ts) {
                        const createdDate = new Date(parsedData.created_at_ts * 1000);
                        createdDateEl.textContent = this.formatDate(createdDate);
                    }
                    
                    if (expiresDateEl && parsedData.expires_at_ts) {
                        const expiresDate = new Date(parsedData.expires_at_ts * 1000);
                        expiresDateEl.textContent = this.formatDate(expiresDate);
                    }
                    
                    // Still fetch fresh data in the background, but don't update UI
                    fetchStatefulInfoSilently();
                    return;
                }
            } catch (e) {
                console.warn('[SettingsForms] Error parsing cached stateful data:', e);
            }
        }

        fetch('/api/stateful/info', {
            cache: 'no-cache',
            headers: {
                'Cache-Control': 'no-cache, no-store, must-revalidate',
                'Pragma': 'no-cache',
                'Expires': '0'
            }
        })
            .then(response => {
                if (!response.ok) {
                    throw new Error(`HTTP error! Status: ${response.status}`);
                }
                return response.json();
             })
            .then(data => {
                // Cache the response with a timestamp for future use
                localStorage.setItem('neutarr-stateful-data', JSON.stringify({
                    ...data,
                    timestamp: Date.now()
                }));
                
                if (createdDateEl) {
                    if (data.created_at_ts) {
                        const createdDate = new Date(data.created_at_ts * 1000);
                        createdDateEl.textContent = this.formatDate(createdDate);
                    } else {
                        createdDateEl.textContent = 'Not yet created';
                    }
                }
                
                if (expiresDateEl) {
                    if (data.expires_at_ts) {
                        const expiresDate = new Date(data.expires_at_ts * 1000);
                        expiresDateEl.textContent = this.formatDate(expiresDate);
                    } else {
                        expiresDateEl.textContent = 'Not set';
                    }
                }
                
                // Store data for other components to use
                if (window.neutarrUI) {
                    window.neutarrUI._cachedStatefulData = data;
                }
            })
            .catch(error => {
                console.error('Error loading stateful info:', error);
                
                // Try using cached data as fallback
                if (cachedStatefulData) {
                    try {
                        const parsedData = JSON.parse(cachedStatefulData);
                        
                        if (createdDateEl && parsedData.created_at_ts) {
                            const createdDate = new Date(parsedData.created_at_ts * 1000);
                            createdDateEl.textContent = this.formatDate(createdDate) + ' (cached)';
                        } else if (createdDateEl) {
                            createdDateEl.textContent = 'Not available';
                        }
                        
                        if (expiresDateEl && parsedData.expires_at_ts) {
                            const expiresDate = new Date(parsedData.expires_at_ts * 1000);
                            expiresDateEl.textContent = this.formatDate(expiresDate) + ' (cached)';
                        } else if (expiresDateEl) {
                            expiresDateEl.textContent = 'Not available';
                        }
                    } catch (e) {
                        if (createdDateEl) createdDateEl.textContent = 'Not available';
                        if (expiresDateEl) expiresDateEl.textContent = 'Not available';
                    }
                } else {
                    if (createdDateEl) createdDateEl.textContent = 'Not available';
                    if (expiresDateEl) expiresDateEl.textContent = 'Not available';
                }
            });
            
        // Helper function to fetch data silently without updating UI
        function fetchStatefulInfoSilently() {
            fetch('/api/stateful/info', {
                cache: 'no-cache',
                headers: {
                    'Cache-Control': 'no-cache, no-store, must-revalidate',
                    'Pragma': 'no-cache',
                    'Expires': '0'
                }
            })
                .then(response => response.ok ? response.json() : null)
                .then(data => {
                    if (data && data.success) {
                        localStorage.setItem('neutarr-stateful-data', JSON.stringify({
                            ...data,
                            timestamp: Date.now()
                        }));
                        
                        if (window.neutarrUI) {
                            window.neutarrUI._cachedStatefulData = data;
                        }
                    }
                })
                .catch(error => console.warn('Silent stateful info fetch failed:', error));
        }
    },
    
    // Update duration display - e.g., convert seconds to hours
    updateDurationDisplay: function() {
        // Function to update a specific sleep duration display
        const updateSleepDisplay = function(inputId, spanId) {
            const input = document.getElementById(inputId);
            const span = document.getElementById(spanId);
            if (!input || !span) return;
            
            const seconds = parseInt(input.value);
            if (isNaN(seconds)) return;
            
            const hours = (seconds / 3600).toFixed(1);
            if (hours < 1) {
                const minutes = Math.round(seconds / 60);
                span.textContent = `${minutes} minutes`;
            } else {
                span.textContent = `${hours} hours`;
            }
        };

        // Update for each app
        updateSleepDisplay('sleep_duration', 'sleep_duration_hours');
        updateSleepDisplay('radarr_sleep_duration', 'radarr_sleep_duration_hours');
        updateSleepDisplay('lidarr_sleep_duration', 'lidarr_sleep_duration_hours');
        updateSleepDisplay('readarr_sleep_duration', 'readarr_sleep_duration_hours');
        updateSleepDisplay('whisparr_sleep_duration', 'whisparr_sleep_duration_hours'); // Added Whisparr
    },
    
    // Setup instance management - test connection buttons and add/remove instance buttons
    setupInstanceManagement: function(container, appType, initialCount) {
        console.log(`Setting up instance management for ${appType} with ${initialCount} instances`);
        
        // Make sure container has the app type set
        const form = container.closest('.settings-form');
        if (form && !form.hasAttribute('data-app-type')) {
            form.setAttribute('data-app-type', appType);
        }

        container.querySelectorAll('.instance-item').forEach((instanceItem) => {
            SettingsForms.bindInstanceNameHeading(instanceItem);
        });
        
        // Add listeners for test connection buttons
        const testButtons = container.querySelectorAll('.test-connection-btn');
        testButtons.forEach(button => {
            button.addEventListener('click', (e) => {
                // Prevent any default form submission
                e.preventDefault();
                
                console.log('Test connection button clicked');
                
                // Get the instance panel containing this button - look for both old and new class names
                const instancePanel = button.closest('.instance-item') || button.closest('.instance-panel');
                if (!instancePanel) {
                    console.error('Could not find instance panel for test button', button);
                    alert('Error: Could not find instance panel');
                    return;
                }
                
                // Get the URL and API key inputs directly within this instance panel
                const urlInput = instancePanel.querySelector('input[name="api_url"]');
                const keyInput = instancePanel.querySelector('input[name="api_key"]');
                
                console.log('Found inputs:', urlInput, keyInput);
                
                if (!urlInput || !keyInput) {
                    console.error('Could not find URL or API key inputs in panel', instancePanel);
                    alert('Error: Could not find URL or API key inputs');
                    return;
                }
                
                const url = urlInput.value.trim();
                const apiKey = keyInput.value.trim();
                
                console.log(`Testing connection for ${appType} - URL: ${url}, API Key: ${apiKey.substring(0, 5)}...`);
                
                if (!url) {
                    alert('Please enter a valid URL');
                    urlInput.focus();
                    return;
                }
                
                if (!apiKey) {
                    alert('Please enter a valid API key');
                    keyInput.focus();
                    return;
                }
                
                // Show testing status
                const originalButtonHTML = button.innerHTML;
                button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Testing...';
                button.disabled = true;
                
                // Make the API request
                fetch(`/api/${appType}/test-connection`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        api_url: url,
                        api_key: apiKey
                    })
                })
                .then(response => {
                    if (!response.ok) {
                        throw new Error(`HTTP error ${response.status}: ${response.statusText}`);
                    }
                    return response.json();
                })
                .then(data => {
                    console.log(`Test connection response:`, data);
                    
                    // Reset button
                    button.disabled = false;
                    
                    if (data.success) {
                        // Success
                        button.innerHTML = '<i class="fas fa-check"></i> Connected!';
                        button.classList.add('test-success');
                        
                        let successMessage = `Successfully connected to ${appType.charAt(0).toUpperCase() + appType.slice(1)}`;
                        if (data.version) {
                            successMessage += ` (version ${data.version})`;
                        }
                        
                        // Alert the user of success
                        alert(successMessage);
                        
                        // Reset button after delay
                        setTimeout(() => {
                            button.innerHTML = originalButtonHTML;
                            button.classList.remove('test-success');
                        }, 3000);
                    } else {
                        // Failure
                        button.innerHTML = '<i class="fas fa-times"></i> Failed';
                        button.classList.add('test-failed');
                        
                        alert(`Connection failed: ${data.message || 'Unknown error'}`);
                        
                        setTimeout(() => {
                            button.innerHTML = originalButtonHTML;
                            button.classList.remove('test-failed');
                        }, 3000);
                    }
                })
                .catch(error => {
                    console.error(`Test connection error:`, error);
                    
                    button.disabled = false;
                    button.innerHTML = '<i class="fas fa-times"></i> Error';
                    button.classList.add('test-failed');
                    
                    alert(`Connection test failed: ${error.message}`);
                    
                    setTimeout(() => {
                        button.innerHTML = originalButtonHTML;
                        button.classList.remove('test-failed');
                    }, 3000);
                });
            });
        });
        
        // Add a button to add new instances (limit to 9 total)
        const addBtn = container.querySelector(`.add-${appType}-instance-btn`);
        if (addBtn) {
            // Function to update the button text with current instance count
            const updateAddButtonText = () => {
                const instancesContainer = container.querySelector('.instances-container');
                if (!instancesContainer) return;
                const currentCount = instancesContainer.querySelectorAll('.instance-item').length;
                addBtn.innerHTML = `<i class="fas fa-plus"></i> Add ${appType.charAt(0).toUpperCase() + appType.slice(1)} Instance (${currentCount}/9)`;
                
                // Disable button if we've reached the maximum
                if (currentCount >= 9) {
                    addBtn.disabled = true;
                    addBtn.title = "Maximum number of instances reached";
                } else {
                    addBtn.disabled = false;
                    addBtn.title = "";
                }
            };
            
            // Initialize button text
            updateAddButtonText();
            
            addBtn.addEventListener('click', function() {
                const instancesContainer = container.querySelector('.instances-container');
                if (!instancesContainer) return;
                
                // Count current instances
                const currentCount = instancesContainer.querySelectorAll('.instance-item').length;
                
                // Don't add more if we have 9 already
                if (currentCount >= 9) {
                    alert("Maximum of 9 instances allowed");
                    return;
                }
                
                // Create new instance div
                const newInstanceDiv = document.createElement('div');
                newInstanceDiv.className = 'instance-item'; // Use instance-item
                newInstanceDiv.dataset.instanceId = currentCount;
                const newInstanceName = `Instance ${currentCount + 1}`;
                
                // Set content for the new instance using the updated structure
                newInstanceDiv.innerHTML = `
                    <div class="instance-header">
                        ${SettingsForms.generateInstanceIdentity(currentCount, newInstanceName)}
                        <div class="instance-actions">
                             <button type="button" class="remove-instance-btn">Remove</button>
                             <button type="button" class="test-connection-btn" data-instance="${currentCount}" style="margin-left: 10px;">
                                <i class="fas fa-plug"></i> Test Connection
                            </button>
                        </div>
                    </div>
                    <div class="instance-content">
                        <div class="setting-item">
                            <label for="${appType}-name-${currentCount}"><span class="info-icon" title="A friendly label to identify this instance in the UI"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Name:</label>
                            <input type="text" id="${appType}-name-${currentCount}" name="name" value="${SettingsForms.escapeHtml(newInstanceName)}" placeholder="Friendly name for this instance">
                            <p class="setting-help">Friendly name for this ${appType} instance. “Default” is reserved for the disabled placeholder.</p>
                        </div>
                        <div class="setting-item">
                            <label for="${appType}-url-${currentCount}"><span class="info-icon" title="The base URL of your ${appType} instance"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;URL:</label>
                            <input type="text" id="${appType}-url-${currentCount}" name="api_url" value="" placeholder="Base URL (e.g., http://localhost:8989)">
                             <p class="setting-help">Base URL for ${appType} (e.g., http://localhost:8989)</p>
                        </div>
                        <div class="setting-item">
                            <label for="${appType}-key-${currentCount}"><span class="info-icon" title="Found in your app's settings under General or Security"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;API Key:</label>
                            <input type="text" id="${appType}-key-${currentCount}" name="api_key" value="" placeholder="API key">
                             <p class="setting-help">API key for ${appType}</p>
                        </div>
                        <div class="setting-item">
                            <label for="${appType}-enabled-${currentCount}"><span class="info-icon" title="Toggle this instance on or off without removing it"><i class="fas fa-info-circle"></i></span>&nbsp;&nbsp;&nbsp;Enabled:</label>
                            <label class="toggle-switch">
                                <input type="checkbox" id="${appType}-enabled-${currentCount}" name="enabled">
                                <span class="toggle-slider"></span>
                            </label>
                        </div>
                    </div>
                `;
                
                // Add the new instance to the container
                instancesContainer.appendChild(newInstanceDiv);
                SettingsForms.bindInstanceNameHeading(newInstanceDiv);
                
                // Update the button text with new count
                updateAddButtonText();
                
                // Add event listener for the remove button
                const removeBtn = newInstanceDiv.querySelector('.remove-instance-btn');
                if (removeBtn) {
                    removeBtn.addEventListener('click', function() {
                        instancesContainer.removeChild(newInstanceDiv);
                        
                        // Update the add button text after removing
                        updateAddButtonText();
                        
                        // Trigger change event to update save button state
                        const changeEvent = new Event('change');
                        container.dispatchEvent(changeEvent);
                    });
                }
                
                // Add event listener for test connection button
                const testBtn = newInstanceDiv.querySelector('.test-connection-btn');
                if (testBtn) {
                    testBtn.addEventListener('click', function() {
                        // Get the URL and API key inputs from the parent instance item
                        const instanceContainer = testBtn.closest('.instance-item') || testBtn.closest('.instance-panel');
                        if (!instanceContainer) {
                            alert('Error: Could not find instance container');
                            return;
                        }
                        
                        const urlInput = instanceContainer.querySelector('input[name="api_url"]');
                        const keyInput = instanceContainer.querySelector('input[name="api_key"]');
                        
                        if (!urlInput || !keyInput) {
                            alert('Error: Could not find URL or API key inputs');
                            return;
                        }
                        
                        const url = urlInput.value.trim();
                        const apiKey = keyInput.value.trim();
                        
                        if (!url) {
                            alert('Please enter a valid URL');
                            urlInput.focus();
                            return;
                        }
                        
                        if (!apiKey) {
                            alert('Please enter a valid API key');
                            keyInput.focus();
                            return;
                        }
                        
                        // Call the test connection function
                        SettingsForms.testConnection(appType, url, apiKey, testBtn);
                    });
                }
                
                // Trigger change event to update save button state
                const changeEvent = new Event('change');
                container.dispatchEvent(changeEvent);
            });
        }
        
        // Set up remove buttons for existing instances
        const removeButtons = container.querySelectorAll('.remove-instance-btn');
        removeButtons.forEach(btn => {
            btn.addEventListener('click', function() {
                const instancePanel = btn.closest('.instance-item') || btn.closest('.instance-panel');
                if (instancePanel && instancePanel.parentNode) {
                    instancePanel.parentNode.removeChild(instancePanel);
                    
                    // Update the button text with new count if updateAddButtonText exists
                    if (typeof updateAddButtonText === 'function') {
                        updateAddButtonText();
                    }
                    
                    // Trigger change event to update save button state
                    const changeEvent = new Event('change');
                    container.dispatchEvent(changeEvent);
                }
            });
        });
    },
    
    // Test connection to an *arr API
    testConnection: function(app, url, apiKey, buttonElement) {
        // Temporarily suppress change detection to prevent the unsaved changes dialog
        if (window.neutarrUI && window.neutarrUI.suppressUnsavedChangesCheck) {
            window.neutarrUI.suppressUnsavedChangesCheck = true;
        }
        
        // Also set a global flag used by the apps module
        window._suppressUnsavedChangesDialog = true;
        
        // Find or create a status message element next to the button
        let statusElement = buttonElement.closest('.instance-actions').querySelector('.connection-message');
        if (!statusElement) {
            statusElement = document.createElement('span');
            statusElement.className = 'connection-message';
            statusElement.style.marginLeft = '10px';
            statusElement.style.fontWeight = 'bold';
            buttonElement.closest('.instance-actions').insertBefore(statusElement, buttonElement);
        }
        
        // Show testing status
        const originalButtonHTML = buttonElement.innerHTML;
        buttonElement.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Testing...';
        buttonElement.disabled = true;
        statusElement.textContent = 'Testing connection...';
        statusElement.style.color = '#888';
        
        console.log(`Testing connection for ${app} - URL: ${url}, API Key: ${apiKey.substring(0, 5)}...`);
        
        if (!url) {
            statusElement.textContent = 'Please enter a valid URL';
            statusElement.style.color = 'red';
            buttonElement.innerHTML = originalButtonHTML;
            buttonElement.disabled = false;
            // Reset suppression flags
            this._resetSuppressionFlags();
            return;
        }
        
        if (!apiKey) {
            statusElement.textContent = 'Please enter a valid API key';
            statusElement.style.color = 'red';
            buttonElement.innerHTML = originalButtonHTML;
            buttonElement.disabled = false;
            // Reset suppression flags
            this._resetSuppressionFlags();
            return;
        }
        
        // Make the API request
        fetch(`/api/${app}/test-connection`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                api_url: url,
                api_key: apiKey
            })
        })
        .then(response => {
            if (!response.ok) {
                throw new Error(`HTTP error ${response.status}: ${response.statusText}`);
            }
            return response.json();
        })
        .then(data => {
            console.log(`Test connection response:`, data);
            
            // Reset button
            buttonElement.disabled = false;
            
            if (data.success) {
                // Success
                buttonElement.innerHTML = '<i class="fas fa-plug"></i> Test Connection';
                
                let successMessage = `Connected successfully`;
                if (data.version) {
                    successMessage += ` (v${data.version})`;
                }
                
                // Show success message
                statusElement.textContent = successMessage;
                statusElement.style.color = 'green';
            } else {
                // Failure
                buttonElement.innerHTML = '<i class="fas fa-plug"></i> Test Connection';
                
                // Show error message
                const errorMsg = data.message || 'Connection failed';
                statusElement.textContent = errorMsg;
                statusElement.style.color = 'red';
            }
            
            // Reset suppression flags after a short delay to handle any potential redirects
            setTimeout(() => {
                this._resetSuppressionFlags();
            }, 500);
        })
        .catch(error => {
            console.error(`Connection test error:`, error);
            
            // Reset button
            buttonElement.innerHTML = originalButtonHTML;
            buttonElement.disabled = false;
            
            // Show error message
            statusElement.textContent = `Error: ${error.message}`;
            statusElement.style.color = 'red';
            
            // Reset suppression flags
            this._resetSuppressionFlags();
        });
    },
    
    // Helper method to reset unsaved changes suppression flags
    _resetSuppressionFlags: function() {
        // Reset all suppression flags
        if (window.neutarrUI) {
            window.neutarrUI.suppressUnsavedChangesCheck = false;
        }
        window._suppressUnsavedChangesDialog = false;
    },
};

// Add CSS for toggle circle
const styleEl = document.createElement('style');
styleEl.innerHTML = `
    .toggle-switch input:checked + .toggle-slider {
        background-color: #50762E !important;
    }
    .toggle-slider:before {
        position: absolute;
        content: "";
        height: 14px;
        width: 14px;
        left: 3px;
        bottom: 3px;
        background-color: white;
        transition: .4s;
        border-radius: 50%;
    }
    .toggle-switch input:checked + .toggle-slider:before {
        transform: translateX(20px);
    }
`;
document.head.appendChild(styleEl);
