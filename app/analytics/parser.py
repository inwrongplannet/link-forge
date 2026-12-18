from functools import lru_cache

from user_agents import parse as parse_ua


# Real traffic has a small set of distinct user-agent strings, and parsing one costs
# real CPU on the redirect hot path, so memoize by the raw header value.
@lru_cache(maxsize=4096)
def extract_browser_and_device(user_agent_string: str) -> tuple[str, str]:
    ua = parse_ua(user_agent_string or "")
    browser = f"{ua.browser.family} {ua.browser.version_string}".strip()
    
    if ua.is_mobile:
        device = "mobile"
    elif ua.is_tablet:
        device = "tablet"
    elif ua.is_pc:
        device = "desktop"
    else:
        device = "other"
        
    return browser, device
