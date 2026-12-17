param([string]$f = 'memberC_levels\levels\level_03_boss.json')
$j = Get-Content $f -Raw -Encoding UTF8 | ConvertFrom-Json
$chars = @{}
foreach ($r in $j.rows) {
    foreach ($c in $r.ToCharArray()) {
        if ($chars.ContainsKey($c)) { $chars[$c] += 1 } else { $chars[$c] = 1 }
    }
}
$chars.GetEnumerator() | Sort-Object Name | ForEach-Object { '{0} = {1}' -f $_.Name, $_.Value }