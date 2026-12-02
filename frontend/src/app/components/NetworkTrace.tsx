type Waypoint = readonly [x: number, y: number];

export function NetworkTrace({
    path,
    waypoints = [],
    delay = 0,
}: {
    path: string;
    waypoints?: readonly Waypoint[];
    delay?: number;
}) {
    const begin = `${delay}s`;
    return (
        <g>
            <path className="network-path" d={path} />
            {waypoints.map(([x, y]) => (
                <g key={`${x}:${y}`}>
                    <circle className="network-ring" cx={x} cy={y} r="7" />
                    <circle className="network-node" cx={x} cy={y} r="2.6" />
                </g>
            ))}
            <circle className="network-pulse" r="3.3" opacity="0">
                <animateMotion path={path} begin={begin} dur="4.2s" />
                <animate
                    attributeName="opacity"
                    values="0;1;1;0"
                    keyTimes="0;0.12;0.84;1"
                    begin={begin}
                    dur="4.2s"
                />
            </circle>
        </g>
    );
}
