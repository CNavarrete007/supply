<?php

namespace App\Libraries;

use CodeIgniter\HTTP\RequestInterface;

final class OriginCheck
{
    public static function isAllowed(RequestInterface $request): bool
    {
        $origin = trim($request->getHeaderLine('Origin'));
        if ($origin === '') {
            return true;
        }

        $parts = parse_url($origin);
        if (
            ! is_array($parts)
            || ! isset($parts['host'])
            || isset($parts['user'])
            || isset($parts['pass'])
        ) {
            return false;
        }

        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        if (! in_array($scheme, ['http', 'https'], true)) {
            return false;
        }

        $originHost  = strtolower((string) $parts['host']) . (isset($parts['port']) ? ':' . $parts['port'] : '');
        $requestHost = strtolower(trim($request->getHeaderLine('Host')));
        if ($originHost === $requestHost) {
            return true;
        }

        $allowedRaw = (string) (getenv('ALLOWED_ORIGINS') ?: '');
        if ($allowedRaw === '') {
            return false;
        }

        $originExact = $scheme . '://' . $originHost;
        $allowed     = array_filter(array_map(
            static fn (string $item): string => rtrim(strtolower(trim($item)), '/'),
            explode(',', $allowedRaw)
        ));

        return in_array($originExact, $allowed, true);
    }
}