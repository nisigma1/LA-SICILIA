# QA-only native bridge. No service, elevation, existing-key enumeration or export API.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$u5cKey = $null
$u5cCreatedProbe = $false
function Convert-U5cBase64Url([byte[]]$Bytes) { return [Convert]::ToBase64String($Bytes).TrimEnd('=').Replace('+','-').Replace('/','_') }
try {
    $u5cInput = [Console]::In.ReadToEnd()
    if ($u5cInput.Length -gt 24000) { throw 'QA_INPUT_SIZE' }
    $u5cRequest = $u5cInput | ConvertFrom-Json
    if (($u5cRequest.PSObject.Properties.Name | Sort-Object) -join ',' -ne 'action,data,keyName,provider') { throw 'QA_INPUT' }
    if ($u5cRequest.keyName -notmatch '^FOX-QA-U5C-[a-f0-9]{64}$') { throw 'QA_KEY_NAME' }
    if ($u5cRequest.provider -notin @('Microsoft Software Key Storage Provider','Microsoft Platform Crypto Provider')) { throw 'QA_PROVIDER' }
    if ($u5cRequest.action -notin @('PROBE','CREATE','OPEN','SIGN_CHALLENGE','SIGN_CHECKPOINT','SIGN_PROVISIONING','SIGN_REGISTRY','SIGN_RECOVERY_BACKUP','SIGN_RECOVERY_PROOF','DELETE_QA')) { throw 'QA_ACTION' }
    $u5cProvider = New-Object System.Security.Cryptography.CngProvider($u5cRequest.provider)
    if ($u5cRequest.action -in @('CREATE','PROBE')) {
        $u5cParameters = New-Object System.Security.Cryptography.CngKeyCreationParameters
        $u5cParameters.Provider = $u5cProvider
        $u5cParameters.ExportPolicy = [System.Security.Cryptography.CngExportPolicies]::None
        $u5cParameters.KeyUsage = [System.Security.Cryptography.CngKeyUsages]::Signing
        $u5cParameters.KeyCreationOptions = [System.Security.Cryptography.CngKeyCreationOptions]::None
        $u5cKey = [System.Security.Cryptography.CngKey]::Create([System.Security.Cryptography.CngAlgorithm]::ECDsaP256,$u5cRequest.keyName,$u5cParameters)
        $u5cCreatedProbe = $u5cRequest.action -eq 'PROBE'
    } else {
        $u5cKey = [System.Security.Cryptography.CngKey]::Open($u5cRequest.keyName,$u5cProvider,[System.Security.Cryptography.CngKeyOpenOptions]::None)
    }
    if ($u5cKey.IsMachineKey -or $u5cKey.ExportPolicy -ne [System.Security.Cryptography.CngExportPolicies]::None -or $u5cKey.Algorithm.Algorithm -ne 'ECDSA_P256' -or $u5cKey.Provider.Provider -ne $u5cRequest.provider) { throw 'QA_KEY_POLICY' }
    if ($u5cRequest.action -eq 'DELETE_QA') {
        $u5cKey.Delete(); $u5cKey = $null
        @{ok=$true;deleted=$true} | ConvertTo-Json -Compress
        exit 0
    }
    $u5cPublicBlob = $u5cKey.Export([System.Security.Cryptography.CngKeyBlobFormat]::EccPublicBlob)
    if ($u5cPublicBlob.Length -ne 72 -or [BitConverter]::ToUInt32($u5cPublicBlob,0) -ne 0x31534345 -or [BitConverter]::ToUInt32($u5cPublicBlob,4) -ne 32) { throw 'QA_PUBLIC_KEY_FORMAT' }
    $u5cExportRefused = $false
    try {
        $u5cUnexpectedPrivate = $u5cKey.Export([System.Security.Cryptography.CngKeyBlobFormat]::EccPrivateBlob)
        [Array]::Clear($u5cUnexpectedPrivate,0,$u5cUnexpectedPrivate.Length)
    } catch { $u5cExportRefused = $true }
    if (-not $u5cExportRefused) { throw 'QA_PRIVATE_EXPORT_ALLOWED' }
    $u5cResult = @{ok=$true;provider=$u5cKey.Provider.Provider;privateExportRefused=$true;hardwareAttested=$false;publicKey=@{kty='EC';crv='P-256';x=(Convert-U5cBase64Url $u5cPublicBlob[8..39]);y=(Convert-U5cBase64Url $u5cPublicBlob[40..71])}}
    if ($u5cRequest.action -in @('SIGN_CHALLENGE','SIGN_CHECKPOINT','SIGN_PROVISIONING','SIGN_REGISTRY','SIGN_RECOVERY_BACKUP','SIGN_RECOVERY_PROOF')) {
        $u5cBytes = [Convert]::FromBase64String($u5cRequest.data)
        if ($u5cBytes.Length -gt 16384) { throw 'QA_SIGN_SIZE' }
        $u5cText = [Text.Encoding]::UTF8.GetString($u5cBytes)
        $u5cPrefix = switch ($u5cRequest.action) { 'SIGN_CHALLENGE' { 'FOX_DEVICE_CHALLENGE_V1' + [char]0 }; 'SIGN_CHECKPOINT' { 'FOX_LOCAL_ENTITLEMENT_STATE_V1' + [char]0 }; 'SIGN_PROVISIONING' { 'FOX_PROVISIONING_PROOF_V1' + [char]0 }; 'SIGN_REGISTRY' { 'FOX_STAFF_STATE_V1' + [char]0 }; 'SIGN_RECOVERY_BACKUP' { 'FOX_RECOVERY_BACKUP_QA_V1' + [char]0 }; 'SIGN_RECOVERY_PROOF' { 'FOX_RECOVERY_DEVICE_PROOF_QA_V1' + [char]0 } }
        if (-not $u5cText.StartsWith($u5cPrefix,[StringComparison]::Ordinal)) { throw 'QA_SIGN_PURPOSE' }
        $u5cPayload = $u5cText.Substring($u5cPrefix.Length) | ConvertFrom-Json
        if ($u5cRequest.action -eq 'SIGN_CHALLENGE' -and ($u5cPayload.environment -ne 'ISOLATED_QA' -or $u5cPayload.purpose -notin @('ENROLL','RENEW'))) { throw 'QA_SIGN_PURPOSE' }
        if ($u5cRequest.action -eq 'SIGN_CHECKPOINT' -and $u5cPayload.format -ne 1) { throw 'QA_SIGN_PURPOSE' }
        if ($u5cRequest.action -eq 'SIGN_PROVISIONING' -and $u5cPayload.purpose -notin @('REQUEST_INITIAL_OWNER','CONFIRM_INITIAL_OWNER')) { throw 'QA_SIGN_PURPOSE' }
        if ($u5cRequest.action -eq 'SIGN_REGISTRY' -and ($u5cPayload.sequence -lt 1 -or $u5cPayload.stateDigest -notmatch '^[a-f0-9]{64}$')) { throw 'QA_SIGN_PURPOSE' }
        if ($u5cRequest.action -eq 'SIGN_RECOVERY_BACKUP' -and ($u5cBytes.Length -gt 8192 -or $u5cPayload.format -ne 'FOX_RECOVERY_BACKUP_QA' -or $u5cPayload.environment -ne 'ISOLATED_QA' -or $u5cPayload.version -notin @(1,2) -or ($u5cPayload.source.operationalSchema -ne 10 -and ($u5cPayload.source.operationalSchema -ne 11 -or $u5cPayload.version -ne 2)) -or $u5cPayload.source.registryVersion -notin @(3,4) -or $u5cPayload.source.generation -lt 1 -or $u5cPayload.source.keyThumbprint -notmatch '^[a-f0-9]{64}$')) { throw 'QA_SIGN_PURPOSE' }
        if ($u5cRequest.action -eq 'SIGN_RECOVERY_BACKUP' -and $u5cPayload.version -eq 2 -and ($u5cPayload.securityState.epoch -lt 1 -or $u5cPayload.securityState.sequence -lt 1 -or $u5cPayload.securityState.digest -notmatch '^[a-f0-9]{64}$')) { throw 'QA_SIGN_PURPOSE' }
        if ($u5cRequest.action -eq 'SIGN_RECOVERY_PROOF' -and $u5cPayload.purpose -notin @('REQUEST_RECOVERY','ISSUE_RECOVERY_GRANT','PREPARE_RECOVERY','CONFIRM_RECOVERY')) { throw 'QA_SIGN_PURPOSE' }
        $u5cEcdsa = New-Object System.Security.Cryptography.ECDsaCng($u5cKey)
        try {
            $u5cEcdsa.HashAlgorithm = [System.Security.Cryptography.CngAlgorithm]::Sha256
            $u5cSignature = $u5cEcdsa.SignData($u5cBytes)
            if ($u5cSignature.Length -ne 64) { throw 'QA_SIGNATURE_ENCODING' }
            $u5cResult.signature = Convert-U5cBase64Url $u5cSignature
        } finally { $u5cEcdsa.Dispose() }
    }
    $u5cResult | ConvertTo-Json -Compress -Depth 4
} catch {
    $u5cError = $_.Exception
    if ($u5cError.InnerException) { $u5cError = $u5cError.InnerException }
    @{ok=$false;code=('0x' + $u5cError.HResult.ToString('X8'))} | ConvertTo-Json -Compress
    exit 1
} finally {
    if ($u5cKey) {
        if ($u5cCreatedProbe) { $u5cKey.Delete() } else { $u5cKey.Dispose() }
    }
}
