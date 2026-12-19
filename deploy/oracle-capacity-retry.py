#!/usr/bin/env python3
"""Retry launching the E-Tarkari Oracle Always Free A1 instance until capacity frees.

Why: Mumbai (ap-mumbai-1, AD-1 only) returned "Out of capacity for shape
VM.Standard.A1.Flex" on 29 manual Create clicks on 2026-12-19. Capacity frees
sporadically; this polls LaunchInstance instead of a human clicking Create.

Safety rails (hard-coded, not options):
- Shape is always VM.Standard.A1.Flex, alternating 2 OCPU/12 GB and the
  1 OCPU/6 GB fallback. Never a paid shape, never E2.1.Micro.
- Region must be ap-mumbai-1 (Boss's home region; Always Free only applies
  in the home region). Refuses to run against any other region.
- If an instance named E-Tarkari already exists (any non-terminated state),
  it reports it and exits without launching a duplicate.
- Boot volume 100 GB (inside the 200 GB Always Free block allowance).
- Only "out of capacity" errors are retried; any other error stops the loop
  so a real problem (auth, quota, bad image) is never hammered.

Prerequisites (one-time, Boss): an OCI API signing key on his user and the
config snippet Oracle shows, saved via secure entry (never chat). Then:
    pip install oci
    python3 deploy/oracle-capacity-retry.py --config ~/.oci/config

On success it prints the instance OCID, state, and public IP, and writes
deploy/oracle-instance.json next to this script. Ingress 80/443 is added to
the subnet security list before launching (idempotent).
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

REGION = "ap-mumbai-1"
DISPLAY_NAME = "E-Tarkari"
SHAPE = "VM.Standard.A1.Flex"
SIZES = [(2, 12), (1, 6)]  # OCPU, GB — both inside Always Free
BOOT_GB = 100
SSH_PUBLIC_KEY = (
    "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDHqTEu7dEF1m09yX96tlVUVAPJD8AwISrUarcnEv9c7 hatch"
)
VCN_NAME = "etarkari-vcn"
SUBNET_NAME = "etarkari-public-subnet"


def is_capacity_error(exc: Exception) -> bool:
    text = str(exc).lower()
    return "out of capacity" in text or "out of host capacity" in text


def find_existing(compute, compartment_id: str):
    for inst in compute.list_instances(compartment_id=compartment_id).data:
        if inst.display_name == DISPLAY_NAME and inst.lifecycle_state not in (
            "TERMINATED",
            "TERMINATING",
        ):
            return inst
    return None


def ensure_network(vcn_client, compartment_id: str) -> str:
    """Create/reuse VCN + IGW + route + security list (22/80/443) + public subnet."""
    import oci

    vcns = [
        v
        for v in vcn_client.list_vcns(compartment_id=compartment_id).data
        if v.display_name == VCN_NAME and v.lifecycle_state == "AVAILABLE"
    ]
    if vcns:
        vcn = vcns[0]
    else:
        vcn = vcn_client.create_vcn(
            oci.core.models.CreateVcnDetails(
                compartment_id=compartment_id,
                display_name=VCN_NAME,
                cidr_blocks=["10.0.0.0/16"],
                dns_label="etarkari",
            )
        ).data
        oci.wait_until(vcn_client, vcn_client.get_vcn(vcn.id), "lifecycle_state", "AVAILABLE")
        vcn = vcn_client.get_vcn(vcn.id).data

    igws = [
        g
        for g in vcn_client.list_internet_gateways(
            compartment_id=compartment_id, vcn_id=vcn.id
        ).data
        if g.lifecycle_state == "AVAILABLE"
    ]
    if igws:
        igw = igws[0]
    else:
        igw = vcn_client.create_internet_gateway(
            oci.core.models.CreateInternetGatewayDetails(
                compartment_id=compartment_id,
                vcn_id=vcn.id,
                display_name="etarkari-igw",
                is_enabled=True,
            )
        ).data

    # Default route table: 0.0.0.0/0 -> IGW (only add if missing).
    rt = vcn_client.get_route_table(vcn.default_route_table_id).data
    if not any(r.destination == "0.0.0.0/0" for r in rt.route_rules or []):
        rules = list(rt.route_rules or []) + [
            oci.core.models.RouteRule(
                destination="0.0.0.0/0",
                destination_type="CIDR_BLOCK",
                network_entity_id=igw.id,
            )
        ]
        vcn_client.update_route_table(
            rt.id, oci.core.models.UpdateRouteTableDetails(route_rules=rules)
        )

    # Default security list: ensure TCP 22/80/443 ingress from anywhere.
    sl = vcn_client.get_security_list(vcn.default_security_list_id).data
    have = {
        (r.tcp_options.destination_port_range.min if r.tcp_options else None)
        for r in sl.ingress_security_rules or []
        if r.protocol == "6" and r.source == "0.0.0.0/0"
    }
    missing = [p for p in (22, 80, 443) if p not in have]
    if missing:
        rules = list(sl.ingress_security_rules or [])
        for port in missing:
            rules.append(
                oci.core.models.IngressSecurityRule(
                    protocol="6",
                    source="0.0.0.0/0",
                    source_type="CIDR_BLOCK",
                    is_stateless=False,
                    tcp_options=oci.core.models.TcpOptions(
                        destination_port_range=oci.core.models.PortRange(
                            min=port, max=port
                        )
                    ),
                )
            )
        vcn_client.update_security_list(
            sl.id,
            oci.core.models.UpdateSecurityListDetails(ingress_security_rules=rules),
        )

    subnets = [
        s
        for s in vcn_client.list_subnets(
            compartment_id=compartment_id, vcn_id=vcn.id
        ).data
        if s.display_name == SUBNET_NAME and s.lifecycle_state == "AVAILABLE"
    ]
    if subnets:
        return subnets[0].id
    subnet = vcn_client.create_subnet(
        oci.core.models.CreateSubnetDetails(
            compartment_id=compartment_id,
            vcn_id=vcn.id,
            display_name=SUBNET_NAME,
            cidr_block="10.0.0.0/24",
            dns_label="public",
            prohibit_public_ip_on_vnic=False,
        )
    ).data
    oci.wait_until(
        vcn_client, vcn_client.get_subnet(subnet.id), "lifecycle_state", "AVAILABLE"
    )
    return subnet.id


def pick_image(compute, compartment_id: str) -> str:
    """Latest Canonical Ubuntu 26.04 aarch64 image; fail loud if none."""
    images = compute.list_images(
        compartment_id=compartment_id,
        operating_system="Canonical Ubuntu",
        operating_system_version="26.04",
        shape=SHAPE,
        sort_by="TIMECREATED",
        sort_order="DESC",
    ).data
    arm = [i for i in images if "aarch64" in (i.display_name or "").lower()]
    if not arm:
        raise SystemExit(
            "No Canonical Ubuntu 26.04 aarch64 image found for A1.Flex in "
            f"{REGION}. Stop and check the console image list — not guessing."
        )
    return arm[0].id


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--config", default=str(Path.home() / ".oci" / "config"))
    # Boss's instruction 2026-12-19: keep trying, but after a time gap —
    # no rapid hammering. Default 10 minutes between attempts.
    ap.add_argument("--interval-seconds", type=int, default=600)
    ap.add_argument("--max-hours", type=float, default=24.0)
    ap.add_argument(
        "--check-only",
        action="store_true",
        help="Validate config/region/existing instance/network/image, launch nothing.",
    )
    args = ap.parse_args()

    try:
        import oci
    except ImportError:
        print("Missing OCI SDK. Run: pip install oci", file=sys.stderr)
        return 2

    config = oci.config.from_file(args.config)
    if config.get("region") != REGION:
        print(
            f"Refusing: config region is {config.get('region')!r}, must be {REGION} "
            "(Always Free only applies in the home region).",
            file=sys.stderr,
        )
        return 2
    oci.config.validate_config(config)
    tenancy = config["tenancy"]

    compute = oci.core.ComputeClient(config)
    vcn_client = oci.core.VirtualNetworkClient(config)
    identity = oci.identity.IdentityClient(config)

    existing = find_existing(compute, tenancy)
    if existing:
        print(
            f"Instance {DISPLAY_NAME} already exists: {existing.id} "
            f"state={existing.lifecycle_state}. Not launching a duplicate."
        )
        return 0

    ads = identity.list_availability_domains(compartment_id=tenancy).data
    if not ads:
        print("No availability domains returned. Stopping.", file=sys.stderr)
        return 2
    ad_name = ads[0].name  # Mumbai has AD-1 only; first AD is the only choice.
    subnet_id = ensure_network(vcn_client, tenancy)
    image_id = pick_image(compute, tenancy)
    print(f"AD={ad_name} subnet={subnet_id} image={image_id}")

    if args.check_only:
        print("Check-only OK: config, region, network, image all resolve. Nothing launched.")
        return 0

    deadline = time.time() + args.max_hours * 3600
    attempt = 0
    while time.time() < deadline:
        ocpus, mem_gb = SIZES[attempt % len(SIZES)]
        attempt += 1
        stamp = time.strftime("%Y-%m-%d %H:%M:%S %Z")
        try:
            inst = compute.launch_instance(
                oci.core.models.LaunchInstanceDetails(
                    compartment_id=tenancy,
                    availability_domain=ad_name,
                    display_name=DISPLAY_NAME,
                    shape=SHAPE,
                    shape_config=oci.core.models.LaunchInstanceShapeConfigDetails(
                        ocpus=float(ocpus), memory_in_gbs=float(mem_gb)
                    ),
                    source_details=oci.core.models.InstanceSourceViaImageDetails(
                        image_id=image_id, boot_volume_size_in_gbs=BOOT_GB
                    ),
                    create_vnic_details=oci.core.models.CreateVnicDetails(
                        subnet_id=subnet_id, assign_public_ip=True
                    ),
                    metadata={"ssh_authorized_keys": SSH_PUBLIC_KEY},
                )
            ).data
        except oci.exceptions.ServiceError as exc:
            if is_capacity_error(exc):
                print(
                    f"[{stamp}] attempt {attempt} ({ocpus} OCPU/{mem_gb} GB): "
                    f"out of capacity, retry in {args.interval_seconds}s",
                    flush=True,
                )
                time.sleep(args.interval_seconds)
                continue
            print(f"[{stamp}] attempt {attempt}: non-capacity error, stopping: {exc}",
                  file=sys.stderr)
            return 1

        print(f"[{stamp}] LAUNCHED {inst.id} at {ocpus} OCPU/{mem_gb} GB, waiting for RUNNING…")
        oci.wait_until(
            compute, compute.get_instance(inst.id), "lifecycle_state", "RUNNING",
            max_wait_seconds=900,
        )
        vnics = compute.list_vnic_attachments(
            compartment_id=tenancy, instance_id=inst.id
        ).data
        public_ip = None
        if vnics:
            public_ip = vcn_client.get_vnic(vnics[0].vnic_id).data.public_ip
        result = {
            "instance_id": inst.id,
            "region": REGION,
            "availability_domain": ad_name,
            "shape": SHAPE,
            "ocpus": ocpus,
            "memory_gb": mem_gb,
            "boot_gb": BOOT_GB,
            "public_ip": public_ip,
            "attempts": attempt,
        }
        out = Path(__file__).with_name("oracle-instance.json")
        out.write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps(result, indent=2))
        print(f"Saved {out}. Next: host setup + deploy (docs/runbooks/deploy.md).")
        return 0

    print(f"No capacity after {attempt} attempts in {args.max_hours}h. Stopping.",
          file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
