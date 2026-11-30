#!/usr/bin/env python3
"""
Settings manager for NeutArr
Handles loading, saving, and providing settings from individual JSON files per app
Supports default configurations for different Arr applications
"""

import json
import logging
import os
import pathlib
import shutil
import stat
import subprocess  # nosec B404
import tempfile
import threading
import time
import time as time_module
from copy import deepcopy
from typing import Any, Callable, Dict, List, Optional

from src.primary.log_redaction import install_sensitive_data_filter, redact_sensitive_data

# Create a simple logger for settings_manager
logging.basicConfig(level=logging.INFO)
install_sensitive_data_filter()
settings_logger = logging.getLogger("settings_manager")

# Settings directory setup - Root config directory can be overridden by environment variable, defaulting to /config
SETTINGS_DIR = pathlib.Path(os.environ.get("NEUTARR_CONFIG_DIR", "/config"))
SETTINGS_DIR.mkdir(parents=True, exist_ok=True)

# Default configs location remains the same
DEFAULT_CONFIGS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "default_configs"))

# Update or add this as a class attribute or constant
KNOWN_APP_TYPES = ["sonarr", "radarr", "lidarr", "readarr", "whisparr", "eros", "general", "swaparr"]
KNOWN_SETTINGS_FILES = {app_name: SETTINGS_DIR / f"{app_name}.json" for app_name in KNOWN_APP_TYPES}
KNOWN_DEFAULT_CONFIG_FILES = {
    app_name: pathlib.Path(DEFAULT_CONFIGS_DIR) / f"{app_name}.json" for app_name in KNOWN_APP_TYPES
}
INSTANCE_APP_TYPES = frozenset({"sonarr", "radarr", "lidarr", "readarr", "whisparr", "eros"})
RESERVED_INSTANCE_NAME = "default"
SEARCH_INTERVAL_APP_TYPES = frozenset({"sonarr", "radarr"})
SEARCH_INTERVAL_SETTINGS = {"missing": "missing_search_interval", "upgrade": "upgrade_search_interval"}
MAX_SEARCH_INTERVAL_SECONDS = 2**53 - 1  # Match the settings UI's safe integer range.

# Add a settings cache with timestamps to avoid excessive disk reads
settings_cache = {}  # Format: {app_name: {'timestamp': timestamp, 'data': settings_dict}}
CACHE_TTL = 5  # Cache time-to-live in seconds
_settings_write_lock = threading.RLock()


def _atomic_write_json(file_path: pathlib.Path, data: Dict[str, Any]) -> None:
    """Durably replace a JSON file without exposing a partial write."""
    file_path.parent.mkdir(parents=True, exist_ok=True)
    existing_mode = stat.S_IMODE(file_path.stat().st_mode) if file_path.exists() else 0o600
    file_descriptor = None
    temp_path = None

    try:
        file_descriptor, temp_name = tempfile.mkstemp(
            dir=file_path.parent,
            prefix=f".{file_path.name}.",
            suffix=".tmp",
        )
        temp_path = pathlib.Path(temp_name)
        os.fchmod(file_descriptor, existing_mode)

        with os.fdopen(file_descriptor, "w", encoding="utf-8") as temp_file:
            file_descriptor = None
            json.dump(data, temp_file, indent=2)
            temp_file.write("\n")
            temp_file.flush()
            os.fsync(temp_file.fileno())

        os.replace(temp_path, file_path)
        temp_path = None

        # Persist the directory entry where the filesystem supports it. Some
        # network filesystems reject directory fsync even though replace works.
        try:
            directory_descriptor = os.open(file_path.parent, os.O_RDONLY)
            try:
                os.fsync(directory_descriptor)
            finally:
                os.close(directory_descriptor)
        except OSError as error:
            settings_logger.debug(f"Unable to fsync settings directory {file_path.parent}: {error}")
    finally:
        if file_descriptor is not None:
            os.close(file_descriptor)
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)


def _validate_app_type(app_name: str) -> bool:
    """Return True when the app name maps to a known settings file."""
    if app_name in KNOWN_APP_TYPES:
        return True
    settings_logger.warning(f"Rejected unknown app type: {app_name}")
    return False


def _normalize_instance_enabled_defaults(app_name: str, settings: Dict[str, Any]) -> bool:
    """Make instance enablement explicit without disabling configured legacy instances."""
    if app_name not in INSTANCE_APP_TYPES:
        return False

    instances = settings.get("instances")
    if not isinstance(instances, list):
        return False

    updated = False
    for instance in instances:
        if not isinstance(instance, dict):
            continue

        api_url = str(instance.get("api_url") or "").strip()
        api_key = str(instance.get("api_key") or "").strip()
        has_complete_connection = bool(api_url and api_key)
        instance_name_parts = str(instance.get("name") or "").strip().casefold().split()
        is_generated_placeholder = instance_name_parts == ["default"] or (
            len(instance_name_parts) == 2 and instance_name_parts[0] == "instance" and instance_name_parts[1].isdigit()
        )

        if "enabled" not in instance:
            # Preserve the previous behavior for configured legacy instances,
            # while incomplete placeholders now fail closed.
            instance["enabled"] = has_complete_connection
            updated = True
        elif instance.get("enabled") is True and is_generated_placeholder and not api_url and not api_key:
            # Migrate untouched placeholders created by older defaults.
            instance["enabled"] = False
            updated = True

    return updated


def validate_instance_names(app_name: str, settings: Dict[str, Any]) -> Optional[str]:
    """Return a user-facing error when an app uses a reserved instance name."""
    if app_name not in INSTANCE_APP_TYPES:
        return None

    instances = settings.get("instances")
    if not isinstance(instances, list):
        return None

    for index, instance in enumerate(instances):
        if not isinstance(instance, dict):
            continue

        normalized_name = " ".join(str(instance.get("name") or "").split()).casefold()
        if normalized_name != RESERVED_INSTANCE_NAME:
            continue

        is_empty_disabled_placeholder = (
            index == 0
            and not bool(instance.get("enabled", False))
            and not str(instance.get("api_url") or "").strip()
            and not str(instance.get("api_key") or "").strip()
        )
        if not is_empty_disabled_placeholder:
            return (
                'The instance name "Default" is reserved for the disabled placeholder. '
                "Choose a descriptive name before configuring or enabling this instance."
            )

    return None


def validate_search_intervals(app_name: str, settings: Dict[str, Any]) -> Optional[str]:
    """Validate shared Sonarr/Radarr intervals without changing legacy sleep settings."""
    if app_name not in SEARCH_INTERVAL_APP_TYPES:
        return None

    for key in SEARCH_INTERVAL_SETTINGS.values():
        value = settings.get(key)
        if value is not None and (
            isinstance(value, bool) or not isinstance(value, int) or not 60 <= value <= MAX_SEARCH_INTERVAL_SECONDS
        ):
            return (
                f"{key} must be null to inherit sleep_duration, or a safe whole number of at least 60 seconds "
                f"(maximum {MAX_SEARCH_INTERVAL_SECONDS} seconds)."
            )

    instances = settings.get("instances")
    if isinstance(instances, list):
        for instance in instances:
            if not isinstance(instance, dict):
                continue
            for key in SEARCH_INTERVAL_SETTINGS.values():
                if key in instance:
                    return f"{key} applies to all {app_name} instances and cannot be set on an individual instance."

    return None


def get_search_interval(app_name: str, operation_type: str, settings: Optional[Dict[str, Any]] = None) -> int:
    """Resolve an operation interval, inheriting the app's existing sleep duration."""
    if operation_type not in SEARCH_INTERVAL_SETTINGS:
        raise ValueError(f"Unknown search operation: {operation_type}")

    app_settings = load_settings(app_name) if settings is None else settings
    legacy_interval = app_settings.get("sleep_duration", 900)
    if app_name not in SEARCH_INTERVAL_APP_TYPES:
        return legacy_interval

    key = SEARCH_INTERVAL_SETTINGS[operation_type]
    value = app_settings.get(key)
    if value is None:
        return legacy_interval
    if isinstance(value, int) and not isinstance(value, bool) and 60 <= value <= MAX_SEARCH_INTERVAL_SECONDS:
        return value

    settings_logger.warning(f"Invalid {key} in existing {app_name} settings; using sleep_duration")
    return legacy_interval


def clear_cache(app_name=None):
    """Clear the settings cache for a specific app or all apps."""
    global settings_cache
    with _settings_write_lock:
        if app_name:
            if app_name in settings_cache:
                settings_logger.debug(f"Clearing cache for {app_name}")
                settings_cache.pop(app_name, None)
        else:
            settings_logger.debug("Clearing entire settings cache")
            settings_cache = {}


def get_settings_file_path(app_name: str) -> pathlib.Path:
    """Get the path to the settings file for a specific app."""
    if not _validate_app_type(app_name):
        raise ValueError(f"Unknown app type: {app_name}")
    return KNOWN_SETTINGS_FILES[app_name]


def get_default_config_path(app_name: str) -> pathlib.Path:
    """Get the path to the default config file for a specific app."""
    if not _validate_app_type(app_name):
        raise ValueError(f"Unknown app type: {app_name}")
    return KNOWN_DEFAULT_CONFIG_FILES[app_name]


# Helper function to load default settings for a specific app
def load_default_app_settings(app_name: str) -> Dict[str, Any]:
    """Load default settings for a specific app from its JSON file."""
    if not _validate_app_type(app_name):
        return {}

    default_file = get_default_config_path(app_name)
    if default_file.exists():
        try:
            with open(default_file, "r") as f:
                return json.load(f)
        except Exception as e:
            settings_logger.error(f"Error loading default settings for {app_name} from {default_file}: {e}")
            return {}
    else:
        settings_logger.warning(f"Default settings file not found for {app_name}: {default_file}")
        return {}


def _ensure_config_exists(app_name: str) -> None:
    """Ensure the config file exists for an app, copying from default if not."""
    if not _validate_app_type(app_name):
        return

    settings_file = get_settings_file_path(app_name)
    if not settings_file.exists():
        default_file = get_default_config_path(app_name)
        if default_file.exists():
            try:
                shutil.copyfile(default_file, settings_file)
                settings_logger.info(f"Created default settings file for {app_name} at {settings_file}")
            except Exception as e:
                settings_logger.error(f"Error copying default settings for {app_name}: {e}")
        else:
            # Create an empty file if no default exists
            settings_logger.warning(f"No default config found for {app_name}. Creating empty settings file.")
            try:
                with open(settings_file, "w") as f:
                    json.dump({}, f)
            except Exception as e:
                settings_logger.error(f"Error creating empty settings file for {app_name}: {e}")


def load_settings(app_type, use_cache=True, persist_defaults=True):
    """
    Load settings for a specific app type

    Args:
        app_type: The app type to load settings for
        use_cache: Whether to use the cached settings if available and recent
        persist_defaults: Whether to save default migration or JSON recovery while loading

    Returns:
        Dict containing the app settings
    """
    global settings_cache

    if not _validate_app_type(app_type):
        return {}

    # Check if we have a valid cache entry
    if use_cache and app_type in settings_cache:
        cache_entry = settings_cache[app_type]
        cache_age = time.time() - cache_entry.get("timestamp", 0)

        if cache_age < CACHE_TTL:
            settings_logger.debug(f"Using cached settings for {app_type} (age: {cache_age:.1f}s)")
            return cache_entry["data"]
        else:
            settings_logger.debug(f"Cache expired for {app_type} (age: {cache_age:.1f}s)")

    # No valid cache entry, load from disk
    settings_file = get_settings_file_path(app_type)
    if not persist_defaults and not settings_file.exists():
        return load_default_app_settings(app_type)
    _ensure_config_exists(app_type)
    try:
        with open(settings_file, "r") as f:
            # Load existing settings
            current_settings = json.load(f)

            # Load defaults to check for missing keys
            default_settings = load_default_app_settings(app_type)

            # Add missing keys from defaults without overwriting existing values
            updated = False
            for key, value in default_settings.items():
                if key not in current_settings:
                    current_settings[key] = value
                    updated = True

            if _normalize_instance_enabled_defaults(app_type, current_settings):
                updated = True

            # If keys were added, save the updated file
            if updated and persist_defaults:
                settings_logger.info(f"Added missing default keys to {app_type}.json")
                save_settings(app_type, current_settings)  # Use save_settings to handle writing

            # Update cache
            settings_cache[app_type] = {"timestamp": time.time(), "data": current_settings}

            return current_settings

    except json.JSONDecodeError:
        settings_logger.error(f"Error decoding JSON from {settings_file}. Restoring from default.")
        # Attempt to restore from default
        default_settings = load_default_app_settings(app_type)
        if persist_defaults:
            save_settings(app_type, default_settings)  # Save the restored defaults

        # Update cache with defaults
        settings_cache[app_type] = {"timestamp": time.time(), "data": default_settings}

        return default_settings
    except Exception as e:
        settings_logger.error(f"Error loading settings for {app_type} from {settings_file}: {e}")
        return {}  # Return empty dict on other errors


def save_settings(app_name: str, settings_data: Dict[str, Any]) -> bool:
    """Save settings for a specific app."""
    if not _validate_app_type(app_name):
        settings_logger.error(f"Attempted to save settings for unknown app type: {app_name}")
        return False

    if not isinstance(settings_data, dict):
        settings_logger.error(f"Refused to save non-object settings for {app_name}")
        return False

    validation_error = validate_instance_names(app_name, settings_data) or validate_search_intervals(
        app_name, settings_data
    )
    if validation_error:
        settings_logger.warning(f"Refused invalid settings for {app_name}: {validation_error}")
        return False

    settings_file = get_settings_file_path(app_name)
    try:
        with _settings_write_lock:
            _atomic_write_json(settings_file, settings_data)
            settings_logger.info(f"Settings saved successfully for {app_name} to {settings_file}")

            # Clear cache for this app to ensure fresh reads
            clear_cache(app_name)

            return True
    except Exception as e:
        settings_logger.error(f"Error saving settings for {app_name} to {settings_file}: {e}")
        return False


def update_settings(app_name: str, update_callback: Callable[[Dict[str, Any]], None]) -> bool:
    """Atomically apply an in-process read/modify/write settings update."""
    if not _validate_app_type(app_name):
        settings_logger.error(f"Attempted to update settings for unknown app type: {app_name}")
        return False

    if not callable(update_callback):
        settings_logger.error(f"Refused non-callable settings update for {app_name}")
        return False

    settings_file = get_settings_file_path(app_name)
    try:
        with _settings_write_lock:
            current_settings = load_settings(app_name, use_cache=False, persist_defaults=False)
            if not isinstance(current_settings, dict):
                settings_logger.error(f"Refused to update non-object settings for {app_name}")
                return False

            updated_settings = deepcopy(current_settings)
            update_callback(updated_settings)
            validation_error = validate_instance_names(app_name, updated_settings) or validate_search_intervals(
                app_name, updated_settings
            )
            if validation_error:
                settings_logger.warning(f"Refused invalid settings update for {app_name}: {validation_error}")
                return False
            _atomic_write_json(settings_file, updated_settings)
            settings_logger.info(f"Settings updated successfully for {app_name} at {settings_file}")
            clear_cache(app_name)
            return True
    except Exception as e:
        settings_logger.error(f"Error updating settings for {app_name} at {settings_file}: {e}")
        return False


def get_setting(app_name: str, key: str, default: Optional[Any] = None) -> Any:
    """Get a specific setting value for an app."""
    settings = load_settings(app_name)
    return settings.get(key, default)


def get_api_url(app_name: str) -> Optional[str]:
    """Get the API URL for a specific app."""
    return get_setting(app_name, "api_url", "")


def get_api_key(app_name: str) -> Optional[str]:
    """Get the API Key for a specific app."""
    return get_setting(app_name, "api_key", "")


def get_all_settings() -> Dict[str, Dict[str, Any]]:
    """Load settings for all known apps."""
    all_settings = {}
    for app_name in KNOWN_APP_TYPES:
        # Only include apps if their config file exists or can be created from defaults
        # Effectively, load_settings ensures the file exists and loads it.
        settings = load_settings(app_name)
        if settings:  # Only add if settings were successfully loaded
            all_settings[app_name] = settings
    return all_settings


def get_configured_apps() -> List[str]:
    """Return a list of app names that have basic configuration (API URL and Key)."""
    configured = []
    for app_name in KNOWN_APP_TYPES:
        settings = load_settings(app_name)

        # First check if there are valid instances configured (multi-instance mode)
        if "instances" in settings and isinstance(settings["instances"], list) and settings["instances"]:
            for instance in settings["instances"]:
                if instance.get("enabled", False) and instance.get("api_url") and instance.get("api_key"):
                    configured.append(app_name)
                    break  # One valid instance is enough to consider the app configured
            continue  # Skip the single-instance check if we already checked instances

        # Fallback to legacy single-instance config
        if settings.get("api_url") and settings.get("api_key"):
            configured.append(app_name)

    settings_logger.info(f"Configured apps: {configured}")
    return configured


def apply_timezone(timezone: str) -> bool:
    """Apply the specified timezone for the current process.

    The Docker entrypoint updates the container's system timezone before
    dropping privileges. At runtime NeutArr only needs to update TZ and notify
    the Python process through time.tzset().
    """
    requested_timezone = timezone or "UTC"
    zoneinfo_path = f"/usr/share/zoneinfo/{requested_timezone}"
    resolved_timezone = requested_timezone

    if not os.path.exists(zoneinfo_path):
        settings_logger.warning(f"Timezone file not found: {zoneinfo_path}. Falling back to UTC")
        resolved_timezone = "UTC"
        zoneinfo_path = "/usr/share/zoneinfo/UTC"

    try:
        os.environ["TZ"] = resolved_timezone
        if hasattr(time_module, "tzset"):
            time_module.tzset()
    except Exception as e:
        settings_logger.error(f"Error applying process timezone {resolved_timezone}: {str(e)}")
        return False

    settings_logger.info(f"Timezone set to {resolved_timezone}")
    return True


# Add a list of known advanced settings for clarity and documentation
ADVANCED_SETTINGS = [
    "api_timeout",
    "command_wait_delay",
    "command_wait_attempts",
    "minimum_download_queue_size",
    "log_refresh_interval_seconds",
    "debug_mode",
    "stateful_management_hours",
    "hourly_cap",
    "ssl_verify",  # Add SSL verification setting
]


def get_advanced_setting(setting_name, default_value=None):
    """
    Get an advanced setting from general settings.

    Advanced settings are now centralized in general settings and no longer stored
    in individual app settings files. This function provides a consistent way to
    access these settings from anywhere in the codebase.

    Args:
        setting_name: The name of the advanced setting to retrieve
        default_value: The default value to return if the setting is not found

    Returns:
        The value of the setting or the default value if not found
    """
    if setting_name not in ADVANCED_SETTINGS:
        settings_logger.warning(f"Requested unknown advanced setting: {setting_name}")

    # Get from general settings
    general_settings = load_settings("general", use_cache=True)
    return general_settings.get(setting_name, default_value)


def get_ssl_verify_setting():
    """
    Get the SSL verification setting.

    Returns:
        bool: True if SSL verification should be enabled (default), False otherwise
    """
    return get_advanced_setting("ssl_verify", True)


# Example usage (for testing purposes, remove later)
if __name__ == "__main__":
    settings_logger.info(f"Known app types: {KNOWN_APP_TYPES}")

    # Ensure defaults are copied if needed
    for app in KNOWN_APP_TYPES:
        _ensure_config_exists(app)

    # Test loading Sonarr settings
    sonarr_settings = load_settings("sonarr")
    settings_logger.info(f"Loaded Sonarr settings: {redact_sensitive_data(json.dumps(sonarr_settings, indent=2))}")

    # Test getting a specific setting
    sonarr_sleep = get_setting("sonarr", "sleep_duration", 999)
    settings_logger.info(f"Sonarr sleep duration: {sonarr_sleep}")

    # Test saving updated settings (example)
    if sonarr_settings:
        sonarr_settings["sleep_duration"] = 850
        save_settings("sonarr", sonarr_settings)
        reloaded_sonarr_settings = load_settings("sonarr")
        settings_logger.info(
            f"Reloaded Sonarr settings after save: "
            f"{redact_sensitive_data(json.dumps(reloaded_sonarr_settings, indent=2))}"
        )

    # Test getting all settings
    all_app_settings = get_all_settings()
    settings_logger.info(f"All loaded settings: {redact_sensitive_data(json.dumps(all_app_settings, indent=2))}")

    # Test getting configured apps
    configured_list = get_configured_apps()
    settings_logger.info(f"Configured apps: {configured_list}")
