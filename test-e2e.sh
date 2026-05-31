#!/usr/bin/env bash
set -e

BASE_URL="http://localhost:7890"

echo "=== Molly Skill Provider E2E Test ==="
echo ""

# Clean up all existing skills
echo "Cleaning up existing skills..."
rtk proxy curl -s -X DELETE "$BASE_URL/api/skills/all" 2>/dev/null || true
echo ""

# Test 1: Local Provider
echo "=== Test 1: Local Provider ==="
echo "Creating test skill..."
mkdir -p /tmp/test-skill-local
cat > /tmp/test-skill-local/skill.md << 'EOF'
---
name: test-local
version: 1.0.0
description: Test local skill
---

# Test Local Skill

This is a test.
EOF

echo "Installing..."
result=$(rtk proxy curl -s -X POST "$BASE_URL/api/skills/install" \
  -H "Content-Type: application/json" \
  -d '{"source": "local:/tmp/test-skill-local"}' 2>&1)
echo "Result: $result"

if echo "$result" | grep -q '"success":true'; then
  echo "✅ Local: PASS"
else
  echo "❌ Local: FAIL"
fi
echo ""

# Test 2: GitHub Provider
echo "=== Test 2: GitHub Provider ==="
echo "Installing github:vercel-labs/skills/skills/find-skills..."
result=$(rtk proxy curl -s -X POST "$BASE_URL/api/skills/install" \
  -H "Content-Type: application/json" \
  -d '{"source": "github:vercel-labs/skills/skills/find-skills"}' 2>&1)
echo "Result: $result"

if echo "$result" | grep -q '"success":true'; then
  echo "✅ GitHub: PASS"
else
  echo "❌ GitHub: FAIL"
fi
echo ""

# Test 3: SkillSh Provider
echo "=== Test 3: SkillSh Provider ==="
echo "Installing skillsh:vercel-labs/skills/find-skills..."
result=$(rtk proxy curl -s -X POST "$BASE_URL/api/skills/install" \
  -H "Content-Type: application/json" \
  -d '{"source": "skillsh:vercel-labs/skills/find-skills"}' 2>&1)
echo "Result: $result"

if echo "$result" | grep -q '"success":true'; then
  echo "✅ SkillSh: PASS"
else
  echo "❌ SkillSh: FAIL"
fi
echo ""

# Test 4: GitLab Provider (will likely fail)
echo "=== Test 4: GitLab Provider ==="
echo "Installing gitlab:gitlab-org/gitlab/skills/find-skills..."
result=$(rtk proxy curl -s -X POST "$BASE_URL/api/skills/install" \
  -H "Content-Type: application/json" \
  -d '{"source": "gitlab:gitlab-org/gitlab/skills/find-skills"}' 2>&1)
echo "Result: $result"

if echo "$result" | grep -q '"success":true'; then
  echo "✅ GitLab: PASS"
else
  echo "❌ GitLab: FAIL (expected - GitLab doesn't have public Claude skills)"
fi
echo ""

# Test 5: ClawhHub Provider
echo "=== Test 5: ClawhHub Provider ==="
echo "Installing clawhub:matrixy/agent-browser-clawdbot..."
result=$(rtk proxy curl -s -X POST "$BASE_URL/api/skills/install" \
  -H "Content-Type: application/json" \
  -d '{"source": "clawhub:matrixy/agent-browser-clawdbot"}' 2>&1)
echo "Result: $result"

if echo "$result" | grep -q '"success":true'; then
  echo "✅ ClawhHub: PASS"
else
  echo "❌ ClawhHub: FAIL"
fi
echo ""

# Test 6: HTTP Provider
echo "=== Test 6: HTTP Provider ==="
echo "Installing http:https://raw.githubusercontent.com/vercel-labs/skills/main/skills/find-skills/SKILL.md..."
result=$(rtk proxy curl -s -X POST "$BASE_URL/api/skills/install" \
  -H "Content-Type: application/json" \
  -d '{"source": "http:https://raw.githubusercontent.com/vercel-labs/skills/main/skills/find-skills/SKILL.md"}' 2>&1)
echo "Result: $result"

if echo "$result" | grep -q '"success":true'; then
  echo "✅ HTTP: PASS"
else
  echo "❌ HTTP: FAIL"
fi
echo ""

# List all installed skills
echo "=== Final: List All Skills ==="
result=$(rtk proxy curl -s "$BASE_URL/api/skills" 2>&1)
echo "$result" | python3 -m json.tool 2>/dev/null || echo "$result"
echo ""

echo "=== E2E Test Complete ==="
