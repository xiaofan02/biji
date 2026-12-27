"""Read-only Linux snapshot on a separate exec channel. No user shell input."""
import time
import threading

PROBE = """LC_ALL=C; export LC_ALL
test -r /proc/stat && test -r /proc/meminfo || exit 1
head -n 1 /proc/stat
grep -E '^(MemTotal|MemAvailable|MemFree|Buffers|Cached):' /proc/meminfo
df -Pk / | awk 'END {print "disk", $2, $3}'
awk '$1 ~ /:$/ && $1 != "lo:" {rx+=$2; tx+=$10} END {printf "net %.0f %.0f\\n",rx,tx}' /proc/net/dev

"""

def parse_snapshot(text, now, previous):
    fields = {row[0]: row[1:] for row in map(str.split, text.splitlines()) if row}
    if not {'cpu', 'MemTotal:'} <= fields.keys():
        raise ValueError('仅支持允许独立执行命令的 Linux SSH 主机')
    cpu = list(map(int, fields['cpu'][:8]))
    total = sum(cpu)
    idle = sum(cpu[3:5])
    memory = int(fields['MemTotal:'][0])
    available = (int(fields['MemAvailable:'][0]) if 'MemAvailable:' in fields else
                 sum(int(fields[key][0]) for key in ('MemFree:', 'Buffers:', 'Cached:')))
    disk = fields.get('disk', [])
    net = fields.get('net', [])
    traffic = list(map(int, net)) if len(net) == 2 else []
    result = dict(cpu=None, memory=memory, used=max(0, memory-available),
                  disk=int(disk[0]) if len(disk) == 2 else None,
                  diskUsed=int(disk[1]) if len(disk) == 2 else None,
                  rx=None, tx=None)
    if previous and now - previous[0] < 15:
        stamp, ticks, resting, counters = previous
        delta = total - ticks
        if delta > 0:
            result['cpu'] = round(100 * max(0, min(1, 1-(idle-resting)/delta)), 1)
        if now > stamp:
            for key, new, old in zip(('rx', 'tx'), traffic, counters):
                if new >= old:
                    result[key] = round((new-old)/(now-stamp))
    return result, (now, total, idle, traffic)


def sample(client, previous):
    channel = client.get_transport().open_session(timeout=5)
    deadline = threading.Timer(8, channel.close)
    deadline.start()
    try:
        channel.settimeout(5)
        channel.exec_command(PROBE)
        with channel.makefile('rb') as stream:
            data = stream.read(8192)
        return parse_snapshot(data.decode('ascii', 'replace'), time.monotonic(), previous)
    finally:
        deadline.cancel()
        channel.close()
